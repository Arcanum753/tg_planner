const GRID_STEP_OPTIONS = [5, 10, 15, 20, 30, 60, 120, 180];

const GRID_REFRESH_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.3M21 3v6h-6"/></svg>';
const GRID_TRASH_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/></svg>';
const GRID_LEFT_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>';
const GRID_RIGHT_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
const GRID_UPLOAD_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>';

const Grids = {
  grids: [],
  loaded: false,
  active: false,
  gridsLoading: false,
  loadPromise: null,
  loadFailed: false,
  scheduled: new Map(),
  scheduledInflight: new Map(),
  dialogs: new Map(),
  dialogsInflight: new Map(),
  dialogsFailed: new Set(),
  busy: new Set(),
  cards: new Map(),
  container: null,

  init() {
    Grids.container = document.getElementById("grids-view");
  },

  async setActive(value) {
    Grids.active = !!value;
    if (!Grids.active) return;
    if (!Grids.container) Grids.container = document.getElementById("grids-view");
    if (!Grids.loaded) {
      Grids.render();
      await Grids.load();
      if (!Grids.active) return;
      Grids.render();
      Grids.refreshAll(true);
      return;
    }
    Grids.render();
    Grids.refreshAll(false);
  },

  async load() {
    if (Grids.loaded) return;
    if (!Grids.loadPromise) {
      Grids.loadPromise = (async () => {
        Grids.gridsLoading = true;
        try {
          const data = await api("/api/grids");
          Grids.grids = Array.isArray(data.grids) ? data.grids : [];
          Grids.loaded = true;
          Grids.loadFailed = false;
        } catch (err) {
          Grids.loadFailed = true;
          reportError(err);
        } finally {
          Grids.gridsLoading = false;
          Grids.loadPromise = null;
        }
      })();
    }
    return Grids.loadPromise;
  },

  render() {
    if (!Grids.container) Grids.container = document.getElementById("grids-view");
    const container = Grids.container;
    if (!container) return;
    Grids.cards.clear();
    const options = GRID_STEP_OPTIONS.map((value) => '<option value="' + value + '"></option>').join("");
    container.innerHTML =
      '<div class="grids-toolbar">' +
      '<div class="grids-title">Сетка отложенных постов</div>' +
      '<button class="btn" data-act="create-grid">+ Создать сетку</button>' +
      '</div>' +
      '<datalist id="grid-step-options">' + options + '</datalist>' +
      '<div class="grids-list" data-role="grids-list"></div>';
    container.querySelector('[data-act="create-grid"]').addEventListener("click", () => Grids.createGrid());
    const list = container.querySelector('[data-role="grids-list"]');
    if (!Grids.loaded) {
      list.innerHTML = '<div class="grids-empty">' +
        (Grids.loadFailed ? "Не удалось загрузить сетки. Откройте вкладку повторно." : "Загрузка сеток…") +
        '</div>';
    } else if (!Grids.grids.length) {
      list.innerHTML = '<div class="grids-empty">Сеток пока нет.<div class="grids-hint">Нажмите «+ Создать сетку», чтобы добавить первую.</div></div>';
    } else {
      for (const grid of Grids.grids) {
        list.appendChild(Grids.renderCard(grid));
      }
    }
    Grids.updateFooters();
  },

  renderCard(grid) {
    const element = document.createElement("div");
    element.className = "grid-card";
    element.innerHTML =
      '<div class="grid-card-head">' +
      '<input class="grid-name" type="text" data-role="name" value="' + esc(grid.name) + '" aria-label="Название сетки">' +
      '<div class="grid-card-actions">' +
      '<button class="icon-btn" data-act="refresh" title="Обновить слоты">' + GRID_REFRESH_SVG + '</button>' +
      '<button class="icon-btn" data-act="delete" title="Удалить сетку">' + GRID_TRASH_SVG + '</button>' +
      '</div>' +
      '</div>' +
      '<div class="field"><label>Аккаунт</label><select data-role="account">' + Grids.buildAccountOptions(grid) + '</select></div>' +
      '<div class="field"><label>Канал</label><select data-role="channel">' + Grids.buildChannelOptions(grid) + '</select></div>' +
      '<div class="field"><label>Дата</label>' +
      '<div class="grid-date-row">' +
      '<button class="grid-date-btn" data-act="prev-day" title="Предыдущий день">' + GRID_LEFT_SVG + '</button>' +
      '<input type="date" data-role="date" value="' + esc(grid.target_date) + '">' +
      '<button class="grid-date-btn" data-act="next-day" title="Следующий день">' + GRID_RIGHT_SVG + '</button>' +
      '</div>' +
      '</div>' +
      '<div class="field-row">' +
      '<div class="field"><label>С</label><input type="time" data-role="start" value="' + esc(grid.start_time) + '"></div>' +
      '<div class="field"><label>По</label><input type="time" data-role="end" value="' + esc(grid.end_time) + '"></div>' +
      '<div class="field grid-step-field"><label>Шаг, мин</label><input type="number" data-role="step" min="1" max="1440" list="grid-step-options" value="' + esc(grid.step_minutes) + '"></div>' +
      '</div>' +
      '<div class="grid-drop" data-role="drop">' +
      '<span class="grid-drop-icon">' + GRID_UPLOAD_SVG + '</span>' +
      '<span>Перетащите файлы сюда или кликните для выбора</span>' +
      '<span>До 10 файлов на пост</span>' +
      '</div>' +
      '<input type="file" multiple class="hidden" data-role="file-input">' +
      '<button class="btn btn-ghost grid-create-btn" data-act="create-post">Создать пост по сетке</button>' +
      '<div class="grid-footer" data-role="footer"></div>';
    const entry = {
      root: element,
      footer: element.querySelector('[data-role="footer"]'),
      drop: element.querySelector('[data-role="drop"]'),
      fileInput: element.querySelector('[data-role="file-input"]'),
      enabled: false,
    };
    Grids.cards.set(grid.id, entry);
    Grids.bindCard(grid, entry);
    const accountId = grid.account_id;
    const accountKnown = accountId && State.accounts.some((account) => String(account.id) === String(accountId));
    if (accountKnown && Grids.knownDialogs(accountId) === null && !Grids.dialogsFailed.has(String(accountId))) {
      Grids.ensureDialogs(accountId).then((list) => {
        if (list === null) return;
        Grids.updateChannelSelect(grid);
        Grids.updateFooters();
      });
    }
    return element;
  },

  bindCard(grid, entry) {
    const nameInput = entry.root.querySelector('[data-role="name"]');
    const accountSelect = entry.root.querySelector('[data-role="account"]');
    const channelSelect = entry.root.querySelector('[data-role="channel"]');
    const dateInput = entry.root.querySelector('[data-role="date"]');
    const startInput = entry.root.querySelector('[data-role="start"]');
    const endInput = entry.root.querySelector('[data-role="end"]');
    const stepInput = entry.root.querySelector('[data-role="step"]');
    const createButton = entry.root.querySelector('[data-act="create-post"]');

    const saveName = () => {
      if (nameInput.dataset.pending === "1") return;
      const value = nameInput.value.trim() || "Новая сетка";
      nameInput.value = value;
      if (value === grid.name) return;
      nameInput.dataset.pending = "1";
      Grids.savePatch(grid, { name: value }, true).finally(() => {
        delete nameInput.dataset.pending;
      });
    };
    nameInput.addEventListener("change", saveName);
    nameInput.addEventListener("blur", saveName);

    accountSelect.addEventListener("change", async () => {
      const value = accountSelect.value;
      Grids.dialogsFailed.delete(String(value));
      const saved = await Grids.savePatch(grid, { account_id: value, chat_id: null, chat_title: "" }, true);
      if (!saved || !value) return;
      const list = await Grids.ensureDialogs(value);
      if (list === null) return;
      Grids.render();
      Grids.refreshAll(false);
    });

    channelSelect.addEventListener("change", async () => {
      const raw = channelSelect.value;
      const option = channelSelect.selectedOptions[0];
      const chatId = raw ? parseInt(raw, 10) : null;
      if (raw && !Number.isFinite(chatId)) return;
      const title = raw && option ? option.textContent : "";
      const saved = await Grids.savePatch(grid, { chat_id: chatId, chat_title: title }, true);
      if (!saved) return;
      await Grids.refetch(saved);
    });

    dateInput.addEventListener("change", async () => {
      const value = dateInput.value;
      if (!value) {
        Grids.render();
        return;
      }
      const saved = await Grids.savePatch(grid, { target_date: value }, true);
      if (!saved) return;
      await Grids.refetch(saved);
    });

    const shiftDay = async (delta) => {
      const parts = String(grid.target_date || "").split("-").map(Number);
      if (parts.length !== 3 || parts.some((item) => !Number.isFinite(item))) return;
      const date = new Date(parts[0], parts[1] - 1, parts[2]);
      date.setDate(date.getDate() + delta);
      const value = Grids.dateKey(date);
      const saved = await Grids.savePatch(grid, { target_date: value }, true);
      if (!saved) return;
      await Grids.refetch(saved);
    };
    entry.root.querySelector('[data-act="prev-day"]').addEventListener("click", () => shiftDay(-1));
    entry.root.querySelector('[data-act="next-day"]').addEventListener("click", () => shiftDay(1));

    const saveTimes = async () => {
      const patch = { start_time: startInput.value, end_time: endInput.value };
      if (patch.start_time === grid.start_time && patch.end_time === grid.end_time) return;
      await Grids.savePatch(grid, patch, false);
    };
    startInput.addEventListener("change", saveTimes);
    endInput.addEventListener("change", saveTimes);

    stepInput.addEventListener("change", async () => {
      const value = parseInt(stepInput.value, 10);
      if (!Number.isFinite(value)) {
        Grids.render();
        return;
      }
      if (value === grid.step_minutes) return;
      await Grids.savePatch(grid, { step_minutes: value }, false);
    });

    entry.root.querySelector('[data-act="refresh"]').addEventListener("click", () => Grids.refreshCard(grid));

    entry.root.querySelector('[data-act="delete"]').addEventListener("click", async () => {
      const confirmed = await confirmDialog(
        "Удалить сетку?",
        "Параметры сетки будут удалены. Отложенные посты в Telegram останутся.",
        "Удалить"
      );
      if (!confirmed) return;
      try {
        await api("/api/grids/" + grid.id, { method: "DELETE" });
        Grids.grids = Grids.grids.filter((item) => item.id !== grid.id);
        Grids.render();
        toast("Сетка удалена", "success");
      } catch (err) {
        reportError(err);
      }
    });

    entry.drop.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (!entry.enabled) {
        event.dataTransfer.dropEffect = "none";
        return;
      }
      event.dataTransfer.dropEffect = "copy";
      entry.drop.classList.add("drop-hover");
    });
    entry.drop.addEventListener("dragleave", () => entry.drop.classList.remove("drop-hover"));
    entry.drop.addEventListener("drop", (event) => {
      event.preventDefault();
      entry.drop.classList.remove("drop-hover");
      if (!entry.enabled) {
        Grids.reportBlocked(grid);
        return;
      }
      const files = Array.from(event.dataTransfer.files || []);
      if (files.length) Grids.handleCreate(grid, files);
    });
    entry.drop.addEventListener("click", () => {
      if (entry.enabled) {
        entry.fileInput.click();
      } else {
        Grids.reportBlocked(grid);
      }
    });
    entry.fileInput.addEventListener("change", () => {
      const files = Array.from(entry.fileInput.files || []);
      entry.fileInput.value = "";
      if (files.length) Grids.handleCreate(grid, files);
    });

    createButton.addEventListener("click", (event) => {
      event.stopPropagation();
      Grids.handleCreate(grid, []);
    });
  },

  buildAccountOptions(grid) {
    let html = '<option value="">Выберите аккаунт</option>';
    let found = false;
    for (const account of State.accounts) {
      const selected = account.id === grid.account_id;
      if (selected) found = true;
      html += '<option value="' + esc(account.id) + '"' + (selected ? " selected" : "") + '>' + esc(account.name) + '</option>';
    }
    if (grid.account_id && !found) {
      html += '<option value="' + esc(grid.account_id) + '" selected disabled>Аккаунт удалён</option>';
    }
    return html;
  },

  buildChannelOptions(grid) {
    if (!grid.account_id) {
      return '<option value="">Сначала выберите аккаунт</option>';
    }
    if (!State.accounts.some((account) => String(account.id) === String(grid.account_id))) {
      if (grid.chat_id !== null && grid.chat_id !== undefined) {
        return '<option value="' + esc(String(grid.chat_id)) + '" selected disabled>' + esc(grid.chat_title || "Аккаунт удалён") + '</option>';
      }
      return '<option value="">Аккаунт удалён</option>';
    }
    const list = Grids.knownDialogs(grid.account_id);
    if (list === null) {
      let html = '<option value="">Загрузка каналов…</option>';
      if (grid.chat_id !== null && grid.chat_id !== undefined) {
        html += '<option value="' + esc(String(grid.chat_id)) + '" selected disabled>' + esc(grid.chat_title || "Канал недоступен") + '</option>';
      }
      return html;
    }
    const chats = list.filter((chat) => chat.can_schedule);
    const saved = chats.find((chat) => String(chat.id) === String(grid.chat_id));
    const hasChannel = grid.chat_id !== null && grid.chat_id !== undefined;
    let html = '<option value=""' + (hasChannel ? "" : " selected") + '>Выберите канал</option>';
    if (hasChannel && !saved) {
      html += '<option value="' + esc(String(grid.chat_id)) + '" selected disabled>' + esc(grid.chat_title || "Канал недоступен") + '</option>';
    }
    for (const chat of chats) {
      const selected = String(chat.id) === String(grid.chat_id);
      html += '<option value="' + esc(String(chat.id)) + '"' + (selected ? " selected" : "") + '>' + esc(chat.title) + '</option>';
    }
    return html;
  },

  updateChannelSelect(grid) {
    const entry = Grids.cards.get(grid.id);
    if (!entry) return;
    const select = entry.root.querySelector('[data-role="channel"]');
    if (select) select.innerHTML = Grids.buildChannelOptions(grid);
  },

  async createGrid() {
    if (!Grids.loaded) return;
    const button = Grids.container ? Grids.container.querySelector('[data-act="create-grid"]') : null;
    if (button) button.disabled = true;
    try {
      const data = await api("/api/grids", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: State.accountId || "" }),
      });
      Grids.grids.push(data.grid);
      Grids.render();
      Grids.refreshAll(false);
    } catch (err) {
      reportError(err);
    } finally {
      const current = Grids.container ? Grids.container.querySelector('[data-act="create-grid"]') : null;
      if (current) current.disabled = false;
    }
  },

  async savePatch(grid, patch, rerender) {
    const merged = {
      name: grid.name,
      account_id: grid.account_id,
      chat_id: grid.chat_id,
      chat_title: grid.chat_title,
      target_date: grid.target_date,
      start_time: grid.start_time,
      end_time: grid.end_time,
      step_minutes: grid.step_minutes,
    };
    Object.assign(merged, patch);
    const error = Grids.validateValues(merged);
    if (error) {
      toast(error, "warning");
      Grids.render();
      return null;
    }
    try {
      const data = await api("/api/grids/" + grid.id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      for (const key of Object.keys(patch)) {
        grid[key] = data.grid[key];
      }
      if (rerender) {
        Grids.render();
      } else {
        Grids.updateFooters();
      }
      return grid;
    } catch (err) {
      reportError(err);
      Grids.render();
      return null;
    }
  },

  validateValues(values) {
    if (!values.target_date || !/^\d{4}-\d{2}-\d{2}$/.test(values.target_date)) {
      return "Укажите дату";
    }
    const start = Grids.timeToMinutes(values.start_time);
    const end = Grids.timeToMinutes(values.end_time);
    if (start === null || end === null) {
      return "Укажите время в формате ЧЧ:ММ";
    }
    if (end <= start) {
      return "Время окончания должно быть позже времени начала";
    }
    const step = values.step_minutes;
    if (!Number.isInteger(step) || step < 1 || step > 1440) {
      return "Шаг должен быть от 1 до 1440 минут";
    }
    return null;
  },

  timeToMinutes(value) {
    const match = /^(\d{2}):(\d{2})$/.exec(value || "");
    if (!match) return null;
    const hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    if (hours > 23 || minutes > 59) return null;
    return hours * 60 + minutes;
  },

  computeSlots(grid) {
    const start = Grids.timeToMinutes(grid.start_time);
    const end = Grids.timeToMinutes(grid.end_time);
    const step = grid.step_minutes;
    if (start === null || end === null) return null;
    if (end <= start) return null;
    if (!Number.isInteger(step) || step < 1 || step > 1440) return null;
    const slots = [];
    for (let minute = start; minute <= end; minute += step) {
      slots.push(minute);
    }
    return slots;
  },

  dateKey(date) {
    return date.getFullYear() + "-" +
      String(date.getMonth() + 1).padStart(2, "0") + "-" +
      String(date.getDate()).padStart(2, "0");
  },

  formatDate(value) {
    const parts = String(value || "").split("-");
    if (parts.length !== 3) return String(value || "");
    return parts[2] + "." + parts[1] + "." + parts[0];
  },

  formatMinute(minute) {
    return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
  },

  formatSlot(minute) {
    return Grids.formatMinute(minute) + ":00";
  },

  slotTimestamp(targetDate, minute) {
    const parts = String(targetDate || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some((item) => !Number.isFinite(item))) return 0;
    return Math.floor(new Date(parts[0], parts[1] - 1, parts[2], Math.floor(minute / 60), minute % 60, 0, 0).getTime() / 1000);
  },

  analyze(grid, posts) {
    const slots = Grids.computeSlots(grid);
    if (!slots) return null;
    const start = slots[0];
    const end = Grids.timeToMinutes(grid.end_time);
    const step = grid.step_minutes;
    const target = grid.target_date;
    const todayKey = Grids.dateKey(new Date());
    const isPastDate = target < todayKey;
    const isToday = target === todayKey;
    const nowSec = Math.floor(Date.now() / 1000);
    const occupied = new Set();
    for (const post of posts) {
      const date = new Date(post.timestamp * 1000);
      if (Grids.dateKey(date) !== target) continue;
      const postMinute = date.getHours() * 60 + date.getMinutes();
      if (postMinute < start || postMinute > end) continue;
      const index = Math.floor((postMinute - start) / step);
      if (index >= 0 && index < slots.length) occupied.add(index);
    }
    const unavailable = slots.map((minute, index) => {
      if (occupied.has(index)) return true;
      if (isPastDate) return true;
      if (isToday && Grids.slotTimestamp(target, minute) <= nowSec) return true;
      return false;
    });
    const available = [];
    unavailable.forEach((flag, index) => {
      if (!flag) available.push(index);
    });
    const candidateIndex = unavailable.filter(Boolean).length;
    let lastOccupiedIndex = -1;
    occupied.forEach((index) => {
      if (index > lastOccupiedIndex) lastOccupiedIndex = index;
    });
    const hasPast = isToday && slots.some((minute) => Grids.slotTimestamp(target, minute) <= nowSec);
    return {
      slots,
      unavailable,
      available,
      candidateIndex,
      lastOccupiedIndex,
      isPastDate,
      hasPast,
      start,
      end,
      step,
    };
  },

  precheck(grid) {
    if (!grid.account_id) {
      return { code: "no-account", text: "Выберите аккаунт" };
    }
    if (!State.accounts.some((account) => String(account.id) === String(grid.account_id))) {
      return { code: "account-missing", text: "Аккаунт удалён — выберите другой", warning: true };
    }
    if (grid.chat_id === null || grid.chat_id === undefined) {
      return { code: "no-channel", text: "Выберите канал" };
    }
    const dialogs = Grids.knownDialogs(grid.account_id);
    if (dialogs === null) {
      return { code: "dialogs-loading", text: "Загрузка каналов…" };
    }
    if (!dialogs.some((chat) => chat.can_schedule && String(chat.id) === String(grid.chat_id))) {
      return { code: "channel-missing", text: "Канал недоступен — выберите другой", warning: true };
    }
    if (!Grids.computeSlots(grid)) {
      return { code: "invalid-range", text: "Проверьте диапазон времени", warning: true };
    }
    if (grid.target_date < Grids.dateKey(new Date())) {
      return { code: "past-date", text: "Дата уже прошла", warning: true };
    }
    return { code: "ok", text: "" };
  },

  readiness(grid) {
    const base = Grids.precheck(grid);
    if (base.code !== "ok") return base;
    const entry = Grids.scheduled.get(Grids.channelKey(grid.account_id, grid.chat_id));
    if (!entry) {
      return { code: "loading", text: "Загрузка отложки…" };
    }
    const analysis = Grids.analyze(grid, entry.posts);
    if (!analysis) {
      return { code: "invalid-range", text: "Проверьте диапазон времени", warning: true };
    }
    if (!analysis.available.length) {
      return { code: "full", text: "День заполнен", warning: true, analysis };
    }
    const next = analysis.slots[analysis.available[0]];
    return {
      code: "ok",
      text: Grids.formatDate(grid.target_date) + " · " + grid.start_time + "–" + grid.end_time +
        " · Следующий слот: " + Grids.formatSlot(next),
      analysis,
    };
  },

  updateFooters() {
    if (!Grids.container) return;
    for (const grid of Grids.grids) {
      const entry = Grids.cards.get(grid.id);
      if (!entry) continue;
      const state = Grids.readiness(grid);
      entry.footer.textContent = state.text;
      entry.footer.classList.toggle("warning", !!state.warning);
      entry.enabled = state.code === "ok" || state.code === "loading";
      entry.drop.classList.toggle("disabled", state.code !== "ok" && state.code !== "loading");
    }
  },

  reportBlocked(grid) {
    const state = Grids.readiness(grid);
    if (state.code === "full" && state.analysis) {
      Grids.showFullDialog(grid, state.analysis);
      return;
    }
    if (state.code === "past-date") {
      Grids.showFullDialog(grid, null);
      return;
    }
    toast(state.text, state.warning ? "warning" : "info");
  },

  async handleCreate(grid, files) {
    if (Grids.busy.has(grid.id)) return;
    const pre = Grids.precheck(grid);
    if (pre.code === "past-date") {
      Grids.showFullDialog(grid, null);
      return;
    }
    if (pre.code !== "ok") {
      toast(pre.text, pre.warning ? "warning" : "info");
      return;
    }
    let accepted = files;
    if (files.length > 10) {
      accepted = files.slice(0, 10);
      toast("Не более 10 файлов на сообщение — лишние отброшены", "warning");
    }
    Grids.busy.add(grid.id);
    try {
      const entry = await Grids.ensureScheduled(grid.account_id, grid.chat_id, true);
      if (!entry) return;
      const analysis = Grids.analyze(grid, entry.posts);
      if (!analysis) {
        toast("Проверьте диапазон времени", "warning");
        return;
      }
      if (!analysis.available.length) {
        Grids.showFullDialog(grid, analysis);
        return;
      }
      const candidate = analysis.candidateIndex < analysis.slots.length ? analysis.slots[analysis.candidateIndex] : null;
      if (candidate !== null && !analysis.unavailable[analysis.candidateIndex]) {
        Grids.openEditor(grid, candidate, accepted);
        return;
      }
      const choice = await Grids.chooseSlot(grid, analysis);
      if (choice !== null) {
        Grids.openEditor(grid, choice, accepted);
      }
    } catch (err) {
      reportError(err);
    } finally {
      Grids.busy.delete(grid.id);
    }
  },

  chooseSlot(grid, analysis) {
    return new Promise((resolve) => {
      const first = analysis.slots[analysis.available[0]];
      const afterIndex = analysis.lastOccupiedIndex + 1;
      const after = afterIndex >= 0 && afterIndex < analysis.slots.length && !analysis.unavailable[afterIndex]
        ? analysis.slots[afterIndex]
        : null;
      let settled = false;
      const finish = (value, close) => {
        if (settled) return;
        settled = true;
        close();
        resolve(value);
      };
      const buttons =
        '<button class="btn" data-act="first">В первый свободный слот (' + Grids.formatSlot(first) + ')</button>' +
        (after !== null && after !== first
          ? '<button class="btn btn-ghost" data-act="after">После последнего поста в сетке (' + Grids.formatSlot(after) + ')</button>'
          : "") +
        '<button class="btn btn-ghost" data-act="cancel">Отмена</button>';
      const handle = openModal(
        '<div class="modal-title">' + esc('В сетке "' + (grid.name || "Новая сетка") + '" есть занятые слоты. Куда поставить пост?') + '</div>' +
        '<div class="modal-actions">' + buttons + '</div>',
        { onClose: (close) => finish(null, close) }
      );
      handle.modal.querySelector('[data-act="first"]').onclick = () => finish(first, handle.close);
      const afterButton = handle.modal.querySelector('[data-act="after"]');
      if (afterButton) afterButton.onclick = () => finish(after, handle.close);
      handle.modal.querySelector('[data-act="cancel"]').onclick = () => finish(null, handle.close);
    });
  },

  fullMessage(grid, analysis) {
    const range = grid.start_time + " – " + grid.end_time;
    if (grid.target_date < Grids.dateKey(new Date())) {
      return "Дата уже прошла. Выберите сегодняшний или будущий день.";
    }
    if (analysis && analysis.hasPast) {
      return "На сегодня свободных слотов не осталось (диапазон " + range + ", шаг " + grid.step_minutes +
        " мин). Выберите другой день или измените шаг сетки.";
    }
    return "День " + Grids.formatDate(grid.target_date) + " с шагом " + grid.step_minutes +
      " мин полностью заполнен (диапазон " + range + "). Выберите другой день или измените шаг сетки.";
  },

  showFullDialog(grid, analysis) {
    const handle = openModal(
      '<div class="modal-title">Нет свободных слотов</div>' +
      '<div class="modal-text">' + esc(Grids.fullMessage(grid, analysis)) + '</div>' +
      '<div class="modal-actions"><button class="btn" data-act="ok">Понятно</button></div>'
    );
    handle.modal.querySelector('[data-act="ok"]').onclick = handle.close;
  },

  openEditor(grid, minute, files) {
    const parts = String(grid.target_date).split("-").map(Number);
    const when = new Date(parts[0], parts[1] - 1, parts[2], Math.floor(minute / 60), minute % 60, 0, 0);
    Editor.openCreate(
      { accountId: grid.account_id, chatId: Number(grid.chat_id), title: grid.chat_title || "Канал" },
      { files, when }
    );
  },

  async refetch(grid) {
    if (!grid.account_id || grid.chat_id === null || grid.chat_id === undefined) return;
    try {
      await Grids.ensureScheduled(grid.account_id, grid.chat_id, true);
    } catch (err) {
      reportError(err);
    }
    Grids.updateFooters();
  },

  async refreshCard(grid) {
    const pre = Grids.precheck(grid);
    if (pre.code !== "ok" && pre.code !== "past-date" && pre.code !== "invalid-range") {
      toast(pre.text, pre.warning ? "warning" : "info");
      return;
    }
    try {
      await Grids.ensureScheduled(grid.account_id, grid.chat_id, true);
      toast("Слоты обновлены", "success");
    } catch (err) {
      reportError(err);
    }
    Grids.updateFooters();
  },

  channelKey(accountId, chatId) {
    return String(accountId) + ":" + String(chatId);
  },

  async ensureScheduled(accountId, chatId, force) {
    if (!accountId || chatId === null || chatId === undefined || chatId === "") return null;
    const key = Grids.channelKey(accountId, chatId);
    if (force) Grids.scheduled.delete(key);
    const cached = Grids.scheduled.get(key);
    if (cached) return cached;
    const inflight = Grids.scheduledInflight.get(key);
    if (inflight) return inflight;
    const promise = (async () => {
      try {
        const data = await api(
          "/api/accounts/" + encodeURIComponent(accountId) + "/chats/" + encodeURIComponent(chatId) + "/scheduled"
        );
        const entry = { posts: Array.isArray(data.posts) ? data.posts : [], fetchedAt: Date.now() };
        Grids.scheduled.set(key, entry);
        return entry;
      } finally {
        Grids.scheduledInflight.delete(key);
      }
    })();
    Grids.scheduledInflight.set(key, promise);
    return promise;
  },

  async refreshAll(force) {
    const pairs = new Map();
    for (const grid of Grids.grids) {
      if (grid.account_id && grid.chat_id !== null && grid.chat_id !== undefined) {
        pairs.set(Grids.channelKey(grid.account_id, grid.chat_id), [grid.account_id, grid.chat_id]);
      }
    }
    if (!pairs.size) {
      Grids.updateFooters();
      return;
    }
    const tasks = [];
    for (const pair of pairs.values()) {
      tasks.push(Grids.ensureScheduled(pair[0], pair[1], force).catch((err) => {
        reportError(err);
        return null;
      }));
    }
    await Promise.all(tasks);
    if (Grids.active) Grids.updateFooters();
  },

  onChannelChanged(accountId, chatId) {
    if (chatId === null || chatId === undefined || chatId === "") return;
    Grids.scheduled.delete(Grids.channelKey(accountId, chatId));
    if (!Grids.active) return;
    Grids.updateFooters();
    Grids.ensureScheduled(accountId, chatId, false).then(() => {
      if (Grids.active) Grids.updateFooters();
    }).catch(reportError);
  },

  onAccountRemoved(accountId) {
    const prefix = String(accountId) + ":";
    for (const key of Array.from(Grids.scheduled.keys())) {
      if (key.indexOf(prefix) === 0) Grids.scheduled.delete(key);
    }
    Grids.dialogs.delete(String(accountId));
    Grids.dialogsFailed.delete(String(accountId));
  },

  knownDialogs(accountId) {
    if (!accountId) return null;
    if (String(accountId) === String(State.accountId)) return State.dialogs;
    const cached = Grids.dialogs.get(String(accountId));
    return cached || null;
  },

  ensureDialogs(accountId) {
    if (!accountId) return Promise.resolve(null);
    if (String(accountId) === String(State.accountId)) return Promise.resolve(State.dialogs);
    const key = String(accountId);
    const cached = Grids.dialogs.get(key);
    if (cached) return Promise.resolve(cached);
    const inflight = Grids.dialogsInflight.get(key);
    if (inflight) return inflight;
    const promise = (async () => {
      try {
        const data = await api("/api/accounts/" + encodeURIComponent(key) + "/dialogs");
        const list = Array.isArray(data.dialogs) ? data.dialogs : [];
        Grids.dialogs.set(key, list);
        Grids.dialogsFailed.delete(key);
        return list;
      } catch (err) {
        Grids.dialogsFailed.add(key);
        reportError(err);
        return null;
      } finally {
        Grids.dialogsInflight.delete(key);
      }
    })();
    Grids.dialogsInflight.set(key, promise);
    return promise;
  },
};
