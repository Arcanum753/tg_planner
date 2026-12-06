const State = {
  configured: false,
  accounts: [],
  accountId: localStorage.getItem("tp_account") || null,
  dialogs: [],
  tabs: [],
  activeTab: null,
  search: "",
  adminOnly: localStorage.getItem("tp_admin_filter") !== "0",
  openOnDoubleClick: localStorage.getItem("tp_dblclick") === "1",
  scheduledSummary: new Map(),
};

async function api(path, options = {}) {
  const response = await fetch(path, options);
  let data = {};
  try {
    data = await response.json();
  } catch (err) {
    data = {};
  }
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error || "Ошибка " + response.status);
    error.floodWait = data.flood_wait || null;
    throw error;
  }
  return data;
}

function apiJson(path, payload) {
  return api(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function toast(message, kind = "info") {
  const root = document.getElementById("toast-root");
  const item = document.createElement("div");
  item.className = "toast " + kind;
  item.textContent = message;
  root.appendChild(item);
  setTimeout(() => item.remove(), kind === "error" ? 7000 : 4000);
}

function reportError(err) {
  toast(err.message || "Неизвестная ошибка", "error");
}

function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openModal(contentHtml, options = {}) {
  const root = document.getElementById("modal-root");
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = '<div class="modal' + (options.wide ? " modal-wide" : "") + '">' + contentHtml + "</div>";
  root.appendChild(overlay);
  const modal = overlay.firstElementChild;
  const close = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const requestClose = () => {
    if (options.onClose) {
      options.onClose(close);
    } else {
      close();
    }
  };
  const onKey = (event) => {
    if (event.key !== "Escape") return;
    if (root.lastElementChild !== overlay) return;
    event.preventDefault();
    requestClose();
  };
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) requestClose();
  });
  document.addEventListener("keydown", onKey);
  return { overlay, modal, close };
}

function confirmDialog(title, message, confirmLabel = "Удалить") {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value, close) => {
      if (settled) return;
      settled = true;
      close();
      resolve(value);
    };
    const handle = openModal(
      '<div class="modal-title">' + esc(title) + '</div>' +
      '<div class="modal-text">' + esc(message) + '</div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-ghost" data-act="cancel">Отмена</button>' +
      '<button class="btn btn-danger" data-act="ok">' + esc(confirmLabel) + '</button>' +
      '</div>',
      { onClose: (close) => finish(false, close) }
    );
    handle.modal.querySelector('[data-act="cancel"]').onclick = () => finish(false, handle.close);
    handle.modal.querySelector('[data-act="ok"]').onclick = () => finish(true, handle.close);
  });
}

function getActiveTab() {
  return State.tabs.find((tab) => tab.key === State.activeTab) || null;
}

const GRIDS_TAB_KEY = "__grids__";
const GRIDS_TAB_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';

function isGridsActive() {
  return State.activeTab === GRIDS_TAB_KEY;
}

function refreshMainView() {
  const active = isGridsActive();
  document.body.classList.toggle("grids-mode", active);
  document.getElementById("grids-view").classList.toggle("hidden", !active);
  if (typeof Grids !== "undefined") {
    Grids.setActive(active);
  }
  if (!active) {
    Calendar.render();
  }
}

function notifyChannelChanged(accountId, chatId) {
  if (typeof Grids !== "undefined") {
    Grids.onChannelChanged(accountId, chatId);
  }
  refreshChatSummary(accountId, chatId);
}

function refreshChatSummary(accountId, chatId) {
  if (!accountId || chatId === null || chatId === undefined || chatId === "") return;
  const key = summaryKey(accountId, chatId);
  api("/api/accounts/" + encodeURIComponent(accountId) + "/scheduled-summary?chat_id=" + encodeURIComponent(chatId))
    .then((data) => {
      const items = Array.isArray(data.summary) ? data.summary : [];
      if (items.length) State.scheduledSummary.set(key, items[0]);
      if (String(State.accountId) === String(accountId)) renderChatList();
    })
    .catch(() => {});
}

function avatarHtml(name, url, small) {
  const cls = "avatar" + (small ? " small" : "");
  if (url) {
    return '<span class="' + cls + '"><img src="' + esc(url) + '" alt=""></span>';
  }
  const initials = (name || "?").trim().split(/\s+/).slice(0, 2).map((part) => part[0].toUpperCase()).join("");
  return '<span class="' + cls + '">' + esc(initials || "?") + '</span>';
}

const CHAT_TYPE_NAMES = {
  channel: "Канал",
  supergroup: "Супергруппа",
  group: "Группа",
  private: "Личный чат",
  bot: "Бот",
  saved: "Избранное",
};

const CHAT_TYPE_ICONS = {
  channel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3l4 4V6L7 10H4z"/><path d="M15 9a4 4 0 0 1 0 6"/></svg>',
  supergroup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.4"/><path d="M15 19a5 5 0 0 1 6-4.9"/></svg>',
  group: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><path d="M16 6a3 3 0 0 1 0 6"/><path d="M18 19a6 6 0 0 0-2-4.5"/></svg>',
  private: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>',
  bot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="8" width="14" height="10" rx="3"/><path d="M12 4v4"/><circle cx="9.5" cy="13" r="1"/><circle cx="14.5" cy="13" r="1"/></svg>',
  saved: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/></svg>',
};

function summaryKey(accountId, chatId) {
  return String(accountId) + ":" + String(chatId);
}

function scheduledCount(posts) {
  const keys = new Set();
  for (const post of posts || []) {
    keys.add(post.grouped_id ? "g" + post.grouped_id : "m" + post.id);
  }
  return keys.size;
}

function summaryText(summary) {
  if (!summary || !summary.count) return "";
  if (!summary.nearest) return "Отложенных постов: " + summary.count;
  const nearest = new Date(summary.nearest * 1000);
  return "Отложенных постов: " + summary.count + " · ближайший " +
    nearest.getDate() + " " + MONTHS_GEN[nearest.getMonth()] + " " + Calendar.fmtTime(summary.nearest);
}

function chatAvatarHtml(chat) {
  const icon = CHAT_TYPE_ICONS[chat.type] || "";
  const name = CHAT_TYPE_NAMES[chat.type] || "";
  return '<span class="chat-avatar">' +
    avatarHtml(chat.title, null, false) +
    (icon ? '<span class="chat-type" title="' + esc(name) + '">' + icon + '</span>' : "") +
    '</span>';
}

async function loadAccounts(autoAuth = true) {
  try {
    const config = await api("/api/config");
    State.configured = config.configured;
    document.getElementById("config-banner").classList.toggle("hidden", config.configured);
    if (!config.configured) {
      renderAccountSelect();
      renderChatList();
      renderTabs();
      refreshMainView();
      if (autoAuth) openAccountModal();
      return;
    }
    const data = await api("/api/accounts");
    State.accounts = data.accounts;
    if (!State.accounts.some((account) => account.id === State.accountId)) {
      State.accountId = State.accounts.length ? State.accounts[0].id : null;
    }
    if (State.accountId) {
      localStorage.setItem("tp_account", State.accountId);
    }
    renderAccountSelect();
    if (State.accountId) {
      await loadDialogs();
    } else {
      State.dialogs = [];
      renderChatList();
    }
    renderTabs();
    refreshMainView();
    if (autoAuth && !State.accounts.length) {
      openAccountModal();
    }
  } catch (err) {
    reportError(err);
  }
}

function renderAccountSelect() {
  const select = document.getElementById("account-select");
  select.innerHTML = "";
  if (!State.accounts.length) {
    const option = document.createElement("option");
    option.textContent = "Нет аккаунтов";
    select.appendChild(option);
    return;
  }
  for (const account of State.accounts) {
    const option = document.createElement("option");
    option.value = account.id;
    option.textContent = account.name + " (" + account.phone + ")" + (account.authorized ? "" : " — не авторизован");
    option.selected = account.id === State.accountId;
    select.appendChild(option);
  }
}

async function loadDialogs(refresh = false) {
  if (!State.accountId) return;
  const data = await api("/api/accounts/" + State.accountId + "/dialogs" + (refresh ? "?refresh=1" : ""));
  State.dialogs = data.dialogs;
  renderChatList();
  loadScheduledSummary(State.accountId, refresh);
}

async function loadScheduledSummary(accountId, refresh) {
  if (!accountId) return;
  try {
    const data = await api(
      "/api/accounts/" + encodeURIComponent(accountId) + "/scheduled-summary" + (refresh ? "?refresh=1" : "")
    );
    const items = Array.isArray(data.summary) ? data.summary : [];
    const prefix = String(accountId) + ":";
    const seen = new Set();
    for (const item of items) {
      const key = summaryKey(accountId, item.chat_id);
      seen.add(key);
      State.scheduledSummary.set(key, item);
    }
    for (const key of Array.from(State.scheduledSummary.keys())) {
      if (key.indexOf(prefix) === 0 && !seen.has(key)) State.scheduledSummary.delete(key);
    }
    if (String(State.accountId) === String(accountId)) renderChatList();
  } catch (err) {
    reportError(err);
  }
}

function updateChatSummary(accountId, chatId, posts) {
  const count = scheduledCount(posts);
  State.scheduledSummary.set(summaryKey(accountId, chatId), {
    chat_id: Number(chatId),
    count,
    nearest: count && posts.length ? posts[0].timestamp : null,
  });
  if (String(State.accountId) === String(accountId)) renderChatList();
}

const LOCK_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

function renderChatList() {
  const list = document.getElementById("chat-list");
  list.innerHTML = "";
  if (!State.configured) {
    list.innerHTML = '<div class="chat-list-empty">Настройте .env, чтобы начать</div>';
    return;
  }
  if (!State.accountId) {
    list.innerHTML = '<div class="chat-list-empty">Добавьте аккаунт кнопкой «+»</div>';
    return;
  }
  const query = State.search.trim().toLowerCase();
  const visible = State.dialogs.filter((chat) => {
    if (State.adminOnly && !chat.can_schedule) return false;
    if (query && !chat.title.toLowerCase().includes(query)) return false;
    return true;
  });
  if (!visible.length) {
    list.innerHTML = '<div class="chat-list-empty">Чаты не найдены</div>';
    return;
  }
  const openHint = State.openOnDoubleClick ? "Двойной клик — открыть календарь" : "Клик — открыть календарь";
  const openChat = (chat) => {
    if (chat.can_schedule) {
      openTab(chat);
    } else {
      toast("Недостаточно прав: отложка доступна создателю или админу с правом публикации, а также в «Избранном»", "warning");
    }
  };
  for (const chat of visible) {
    const item = document.createElement("div");
    const key = State.accountId + ":" + chat.id;
    const active = State.activeTab === key;
    const summary = State.scheduledSummary.get(summaryKey(State.accountId, chat.id));
    const count = summary && summary.count > 0 ? summary.count : 0;
    item.className = "chat-item" + (chat.can_schedule ? "" : " locked") + (active ? " active" : "");
    const hint = chat.can_schedule ? openHint : "Отложенные посты недоступны в этом чате";
    item.title = count ? summaryText(summary) + " · " + hint : hint;
    item.innerHTML =
      chatAvatarHtml(chat) +
      '<span class="chat-title">' + esc(chat.title) + '</span>' +
      (count ? '<span class="chat-badge">' + (count > 99 ? "99+" : count) + '</span>' : "") +
      (chat.can_schedule ? "" : '<span class="lock-icon">' + LOCK_SVG + '</span>');
    item.addEventListener("click", () => {
      if (!State.openOnDoubleClick) openChat(chat);
    });
    item.addEventListener("dblclick", () => {
      if (State.openOnDoubleClick) openChat(chat);
    });
    list.appendChild(item);
  }
}

function openTab(chat) {
  const key = State.accountId + ":" + chat.id;
  let tab = State.tabs.find((item) => item.key === key);
  if (!tab) {
    tab = {
      key,
      accountId: State.accountId,
      chatId: chat.id,
      title: chat.title,
      posts: [],
      loaded: false,
      loading: false,
      fresh: true,
    };
    State.tabs.push(tab);
  }
  State.activeTab = key;
  renderTabs();
  refreshMainView();
  loadTabPosts(tab);
}

async function loadTabPosts(tab) {
  if (tab.loading) return;
  tab.loading = true;
  try {
    const data = await api("/api/accounts/" + tab.accountId + "/chats/" + tab.chatId + "/scheduled");
    tab.posts = data.posts;
    tab.loaded = true;
    updateChatSummary(tab.accountId, tab.chatId, tab.posts);
    if (tab.fresh) {
      tab.fresh = false;
      if (tab.posts.length && State.activeTab === tab.key) {
        Calendar.focusNearest(tab.posts[0].timestamp);
      }
    }
  } catch (err) {
    tab.fresh = false;
    reportError(err);
  } finally {
    tab.loading = false;
  }
  if (State.activeTab === tab.key) {
    Calendar.render();
  }
}

function reloadActiveTab() {
  const tab = getActiveTab();
  if (tab) loadTabPosts(tab);
}

async function deleteScheduledPost(tab, post) {
  const ids = post.grouped_id
    ? tab.posts.filter((item) => item.grouped_id === post.grouped_id).map((item) => item.id)
    : [post.id];
  const confirmed = await confirmDialog(
    "Удалить пост?",
    ids.length > 1
      ? "Будет удалён весь альбом из " + ids.length + " сообщений без возможности восстановления."
      : "Отложенный пост будет удалён без возможности восстановления.",
    "Удалить"
  );
  if (!confirmed) return false;
  try {
    for (const id of ids) {
      await apiJson("/api/posts/delete", {
        account_id: tab.accountId,
        chat_id: tab.chatId,
        message_id: id,
      });
    }
    notifyChannelChanged(tab.accountId, tab.chatId);
    toast("Пост удалён", "success");
    reloadActiveTab();
    return true;
  } catch (err) {
    reportError(err);
    return false;
  }
}

function closeTab(key) {
  State.tabs = State.tabs.filter((tab) => tab.key !== key);
  if (State.activeTab === key) {
    State.activeTab = State.tabs.length ? State.tabs[State.tabs.length - 1].key : null;
  }
  renderTabs();
  refreshMainView();
}

const CLOSE_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function renderTabs() {
  const container = document.getElementById("tabs");
  container.innerHTML = "";
  const gridsTab = document.createElement("div");
  gridsTab.className = "tab tab-system" + (isGridsActive() ? " active" : "");
  gridsTab.innerHTML = '<span class="tab-icon">' + GRIDS_TAB_ICON + '</span><span class="tab-title">Сетка</span>';
  gridsTab.addEventListener("click", () => {
    State.activeTab = GRIDS_TAB_KEY;
    renderTabs();
    refreshMainView();
  });
  container.appendChild(gridsTab);
  for (const tab of State.tabs) {
    const element = document.createElement("div");
    element.className = "tab" + (tab.key === State.activeTab ? " active" : "");
    element.innerHTML =
      '<span class="tab-title">' + esc(tab.title) + '</span>' +
      '<button class="tab-close" title="Закрыть вкладку">' + CLOSE_SVG + '</button>';
    element.addEventListener("click", () => {
      State.activeTab = tab.key;
      renderTabs();
      refreshMainView();
    });
    const closeButton = element.querySelector(".tab-close");
    if (closeButton) {
      closeButton.addEventListener("click", (event) => {
        event.stopPropagation();
        closeTab(tab.key);
      });
    }
    container.appendChild(element);
  }
  renderChatList();
}

function openAccountModal(prefillPhone) {
  const apiBlock = State.configured ? "" :
    '<div class="modal-section-title">Подключение к Telegram</div>' +
    '<div class="field-row">' +
    '<div class="field"><label>API_ID</label><input type="text" data-role="api-id" placeholder="1234567" autocomplete="off"></div>' +
    '<div class="field"><label>API_HASH</label><input type="text" data-role="api-hash" placeholder="0123456789abcdef…" autocomplete="off"></div>' +
    '</div>' +
    '<div class="modal-text">API_ID и API_HASH создаются на my.telegram.org в разделе API development tools и сохраняются автоматически.</div>' +
    '<div class="modal-section-title">Аккаунт</div>';
  const handle = openModal(
    '<div class="modal-title">Авторизация Telegram</div>' +
    apiBlock +
    '<div class="field">' +
    '<label>Номер телефона в международном формате</label>' +
    '<div class="field-inline">' +
    '<input type="tel" data-role="phone" placeholder="+79001234567" autocomplete="off">' +
    '<button class="btn btn-ghost" data-act="send-code">Получить код</button>' +
    '</div>' +
    '</div>' +
    '<div class="field">' +
    '<label>Код из Telegram</label>' +
    '<input type="text" data-role="code" placeholder="12345" autocomplete="off">' +
    '</div>' +
    '<div class="field">' +
    '<label>Пароль 2FA (если включён)</label>' +
    '<input type="password" data-role="password" placeholder="Оставьте пустым, если пароля нет" autocomplete="off">' +
    '</div>' +
    '<div class="modal-text" data-role="status"></div>' +
    '<div class="modal-actions">' +
    '<button class="btn btn-ghost" data-act="cancel">Отмена</button>' +
    '<button class="btn" data-act="login">Войти</button>' +
    '</div>'
  );
  const modal = handle.modal;
  const phoneInput = modal.querySelector('[data-role="phone"]');
  const codeInput = modal.querySelector('[data-role="code"]');
  const passwordInput = modal.querySelector('[data-role="password"]');
  const status = modal.querySelector('[data-role="status"]');
  const sendBtn = modal.querySelector('[data-act="send-code"]');
  const loginBtn = modal.querySelector('[data-act="login"]');
  let codeSent = false;
  let needPassword = false;
  let busy = false;

  const setBusy = (value) => {
    busy = value;
    sendBtn.disabled = value;
    loginBtn.disabled = value;
  };

  const finish = async () => {
    toast("Аккаунт добавлен", "success");
    handle.close();
    await loadAccounts();
  };

  const sendCode = async () => {
    if (busy) return;
    const phone = phoneInput.value.trim();
    if (!phone) {
      toast("Введите номер телефона", "warning");
      phoneInput.focus();
      return;
    }
    setBusy(true);
    status.textContent = "Отправляем код…";
    try {
      if (!State.configured) {
        const apiId = modal.querySelector('[data-role="api-id"]').value.trim();
        const apiHash = modal.querySelector('[data-role="api-hash"]').value.trim();
        if (!apiId || !apiHash) {
          toast("Заполните API_ID и API_HASH", "warning");
          return;
        }
        await apiJson("/api/config", { api_id: apiId, api_hash: apiHash });
        State.configured = true;
        document.getElementById("config-banner").classList.add("hidden");
      }
      await apiJson("/api/accounts/start", { phone });
      codeSent = true;
      needPassword = false;
      status.textContent = "Код отправлен в Telegram";
      codeInput.focus();
    } catch (err) {
      status.textContent = "";
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const login = async () => {
    if (busy) return;
    const phone = phoneInput.value.trim();
    if (!phone) {
      toast("Введите номер телефона", "warning");
      phoneInput.focus();
      return;
    }
    if (!codeSent) {
      toast("Сначала нажмите «Получить код»", "warning");
      return;
    }
    setBusy(true);
    try {
      if (needPassword) {
        if (!passwordInput.value) {
          toast("Введите пароль 2FA", "warning");
          passwordInput.focus();
          return;
        }
        status.textContent = "Проверяем пароль…";
        await apiJson("/api/accounts/2fa", { phone, password: passwordInput.value });
        await finish();
        return;
      }
      const code = codeInput.value.trim();
      if (!code) {
        toast("Введите код из Telegram", "warning");
        codeInput.focus();
        return;
      }
      status.textContent = "Проверяем код…";
      const data = await apiJson("/api/accounts/verify", { phone, code });
      if (data.need_password) {
        if (passwordInput.value) {
          status.textContent = "Проверяем пароль…";
          await apiJson("/api/accounts/2fa", { phone, password: passwordInput.value });
          await finish();
        } else {
          needPassword = true;
          status.textContent = "Аккаунт защищён паролем 2FA — введите пароль и нажмите «Войти»";
          passwordInput.focus();
        }
      } else {
        await finish();
      }
    } catch (err) {
      status.textContent = "";
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  sendBtn.onclick = sendCode;
  loginBtn.onclick = login;
  modal.querySelector('[data-act="cancel"]').onclick = handle.close;
  phoneInput.addEventListener("input", () => {
    codeSent = false;
    needPassword = false;
  });
  phoneInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      sendCode();
    }
  });
  [codeInput, passwordInput].forEach((input) => {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        login();
      }
    });
  });
  if (prefillPhone) {
    phoneInput.value = prefillPhone;
  }
  phoneInput.focus();
}

async function removeAccountById(accountId) {
  const account = State.accounts.find((item) => item.id === accountId);
  if (!account) {
    toast("Аккаунт не найден", "warning");
    return false;
  }
  const confirmed = await confirmDialog(
    "Выйти и удалить аккаунт?",
    "Будет выполнен выход из Telegram, сессия и аватар будут удалены с диска. Отложенные посты на сервере останутся.",
    "Выйти и удалить"
  );
  if (!confirmed) return false;
  try {
    await api("/api/accounts/" + account.id, { method: "DELETE" });
    State.tabs = State.tabs.filter((tab) => tab.accountId !== account.id);
    if (State.activeTab !== GRIDS_TAB_KEY && !State.tabs.some((tab) => tab.key === State.activeTab)) {
      State.activeTab = State.tabs.length ? State.tabs[0].key : null;
    }
    if (typeof Grids !== "undefined") {
      Grids.onAccountRemoved(account.id);
    }
    toast("Аккаунт удалён", "success");
    await loadAccounts(false);
    return true;
  } catch (err) {
    reportError(err);
    return false;
  }
}

async function removeCurrentAccount() {
  if (!State.accountId) {
    toast("Нет выбранного аккаунта", "warning");
    return;
  }
  await removeAccountById(State.accountId);
}

function settingsAccountRow(account) {
  return '<div class="settings-account" data-id="' + esc(account.id) + '">' +
    avatarHtml(account.name, account.avatar, true) +
    '<div class="settings-account-info">' +
    '<div class="settings-account-name">' + esc(account.name) + '</div>' +
    '<div class="settings-account-phone">' + esc(account.phone) +
    (account.authorized ? "" : ' <span class="badge badge-warn">не авторизован</span>') +
    '</div>' +
    '</div>' +
    (account.authorized ? "" : '<button class="btn btn-ghost" data-act="relogin">Войти</button>') +
    '<button class="btn btn-danger" data-act="remove">Удалить</button>' +
    '</div>';
}

async function openSettings() {
  let config = { configured: false, api_id: "", api_hash: "" };
  try {
    config = await api("/api/config");
  } catch (err) {
    reportError(err);
  }
  const handle = openModal(
    '<div class="modal-title">Настройки</div>' +
    '<div class="modal-section-title">Подключение к Telegram</div>' +
    '<div class="field-row">' +
    '<div class="field"><label>API_ID</label><input type="text" data-role="api-id" autocomplete="off"></div>' +
    '<div class="field"><label>API_HASH</label><input type="text" data-role="api-hash" autocomplete="off"></div>' +
    '</div>' +
    '<div><button class="btn btn-ghost" data-act="save-config">Сохранить подключение</button></div>' +
    '<div class="modal-section-title">Интерфейс</div>' +
    '<label class="filter-row"><input type="checkbox" data-role="dblclick"><span>Открывать чат двойным кликом</span></label>' +
    '<div class="modal-section-title">Аккаунты</div>' +
    '<div data-role="accounts"></div>' +
    '<div class="modal-actions">' +
    '<button class="btn btn-ghost" data-act="add">Добавить аккаунт</button>' +
    '<button class="btn" data-act="close">Закрыть</button>' +
    '</div>',
    { wide: true }
  );
  const modal = handle.modal;
  modal.querySelector('[data-role="api-id"]').value = config.api_id || "";
  modal.querySelector('[data-role="api-hash"]').value = config.api_hash || "";
  const dblclickInput = modal.querySelector('[data-role="dblclick"]');
  dblclickInput.checked = State.openOnDoubleClick;
  dblclickInput.addEventListener("change", () => {
    State.openOnDoubleClick = dblclickInput.checked;
    localStorage.setItem("tp_dblclick", dblclickInput.checked ? "1" : "0");
    renderChatList();
  });

  const renderList = () => {
    const holder = modal.querySelector('[data-role="accounts"]');
    holder.innerHTML = State.accounts.length
      ? State.accounts.map(settingsAccountRow).join("")
      : '<div class="modal-text">Аккаунтов пока нет — добавьте первый.</div>';
    holder.querySelectorAll(".settings-account").forEach((row) => {
      const accountId = row.dataset.id;
      const relogin = row.querySelector('[data-act="relogin"]');
      if (relogin) {
        relogin.onclick = () => {
          const account = State.accounts.find((item) => item.id === accountId);
          handle.close();
          openAccountModal(account ? account.phone : "");
        };
      }
      row.querySelector('[data-act="remove"]').onclick = async () => {
        const removed = await removeAccountById(accountId);
        if (removed) renderList();
      };
    });
  };

  modal.querySelector('[data-act="save-config"]').onclick = async () => {
    const apiId = modal.querySelector('[data-role="api-id"]').value.trim();
    const apiHash = modal.querySelector('[data-role="api-hash"]').value.trim();
    try {
      await apiJson("/api/config", { api_id: apiId, api_hash: apiHash });
      State.configured = true;
      document.getElementById("config-banner").classList.add("hidden");
      toast("Подключение сохранено", "success");
      await loadAccounts(false);
      renderList();
    } catch (err) {
      reportError(err);
    }
  };
  modal.querySelector('[data-act="add"]').onclick = () => {
    handle.close();
    openAccountModal();
  };
  modal.querySelector('[data-act="close"]').onclick = handle.close;
  renderList();
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("tp_theme", theme);
}

function init() {
  applyTheme(localStorage.getItem("tp_theme") || "dark");
  const MIN_HOURS = 200;
  const MAX_HOURS = 600;
  const MIN_CALENDAR = 360;
  const sidebarWidth = () => (document.body.classList.contains("sidebar-collapsed") ? 44 : 300);
  const hoursMax = () => Math.max(
    MIN_HOURS,
    Math.min(MAX_HOURS, window.innerWidth - sidebarWidth() - MIN_CALENDAR - 6)
  );
  const clampHours = (value) => Math.min(Math.max(Math.round(value) || 280, MIN_HOURS), hoursMax());
  const currentHoursWidth = () => parseInt(getComputedStyle(document.documentElement).getPropertyValue("--hours-w"), 10) || 280;
  const applyHoursWidth = (value) => {
    document.documentElement.style.setProperty("--hours-w", clampHours(value) + "px");
  };
  const applySidebar = (collapsed) => {
    document.body.classList.toggle("sidebar-collapsed", collapsed);
    localStorage.setItem("tp_sidebar", collapsed ? "1" : "0");
    applyHoursWidth(currentHoursWidth());
  };
  const applyHoursSide = (side) => {
    document.body.classList.toggle("hours-left", side === "left");
    localStorage.setItem("tp_hours_side", side === "left" ? "left" : "right");
    applyHoursWidth(currentHoursWidth());
  };
  document.getElementById("sidebar-collapse").addEventListener("click", () => applySidebar(true));
  document.getElementById("sidebar-expand").addEventListener("click", () => applySidebar(false));
  applySidebar(localStorage.getItem("tp_sidebar") === "1");
  const splitter = document.getElementById("splitter");
  applyHoursWidth(parseInt(localStorage.getItem("tp_hours_w") || "280", 10));
  applyHoursSide(localStorage.getItem("tp_hours_side") === "left" ? "left" : "right");
  document.getElementById("hours-side").addEventListener("click", () => {
    applyHoursSide(document.body.classList.contains("hours-left") ? "right" : "left");
  });
  splitter.addEventListener("mousedown", (event) => {
    event.preventDefault();
    splitter.classList.add("active");
    document.body.classList.add("resizing");
    const fromLeft = document.body.classList.contains("hours-left");
    const onMove = (moveEvent) => {
      applyHoursWidth(fromLeft
        ? moveEvent.clientX - sidebarWidth()
        : window.innerWidth - moveEvent.clientX);
    };
    const onUp = () => {
      splitter.classList.remove("active");
      document.body.classList.remove("resizing");
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      localStorage.setItem("tp_hours_w", String(currentHoursWidth()));
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });
  window.addEventListener("resize", () => applyHoursWidth(currentHoursWidth()));
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  });
  document.getElementById("account-select").addEventListener("change", async (event) => {
    State.accountId = event.target.value;
    localStorage.setItem("tp_account", State.accountId);
    try {
      await loadDialogs();
      if (typeof Grids !== "undefined" && isGridsActive()) {
        Grids.setActive(true);
      }
    } catch (err) {
      reportError(err);
    }
  });
  document.getElementById("account-add").addEventListener("click", () => openAccountModal());
  document.getElementById("account-remove").addEventListener("click", removeCurrentAccount);
  document.getElementById("settings-btn").addEventListener("click", openSettings);
  document.getElementById("chat-search").addEventListener("input", (event) => {
    State.search = event.target.value;
    renderChatList();
  });
  const adminFilter = document.getElementById("admin-filter");
  adminFilter.checked = State.adminOnly;
  adminFilter.addEventListener("change", () => {
    State.adminOnly = adminFilter.checked;
    localStorage.setItem("tp_admin_filter", State.adminOnly ? "1" : "0");
    renderChatList();
  });
  Calendar.bind();
  if (typeof Grids !== "undefined") {
    Grids.init();
  }
  loadAccounts();
}

document.addEventListener("DOMContentLoaded", init);
