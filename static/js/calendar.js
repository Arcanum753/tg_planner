const MONTHS_NOM = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const WEEKDAYS_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

const MEDIA_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.4 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
const TRASH_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/></svg>';

const Calendar = {
  view: localStorage.getItem("tp_view") || "week",
  cursor: new Date(),
  precision: parseInt(localStorage.getItem("tp_precision") || "60", 10),

  bind() {
    document.querySelectorAll(".view-switch button").forEach((button) => {
      button.addEventListener("click", () => {
        Calendar.view = button.dataset.view;
        localStorage.setItem("tp_view", Calendar.view);
        Calendar.render();
      });
    });
    document.getElementById("nav-prev").addEventListener("click", () => Calendar.navigate(-1));
    document.getElementById("nav-next").addEventListener("click", () => Calendar.navigate(1));
    document.getElementById("nav-today").addEventListener("click", () => {
      Calendar.cursor = new Date();
      Calendar.render();
    });
    document.getElementById("refresh-btn").addEventListener("click", async () => {
      try {
        await loadDialogs(true);
        reloadActiveTab();
        toast("Данные обновлены", "success");
      } catch (err) {
        reportError(err);
      }
    });
    document.querySelectorAll("#precision-switch button").forEach((button) => {
      button.addEventListener("click", () => {
        Calendar.precision = parseInt(button.dataset.precision, 10);
        localStorage.setItem("tp_precision", String(Calendar.precision));
        Calendar.render();
      });
    });
  },

  focusNearest(timestamp) {
    const target = new Date(timestamp * 1000);
    const previous = Calendar.cursor;
    let visible = false;
    if (Calendar.view === "day") {
      visible = Calendar.dateKey(previous) === Calendar.dateKey(target);
    } else if (Calendar.view === "week") {
      const start = new Date(Calendar.monday(previous).getTime());
      const end = new Date(start);
      end.setDate(end.getDate() + 7);
      visible = target.getTime() >= start.getTime() && target.getTime() < end.getTime();
    } else if (Calendar.view === "month") {
      visible = previous.getFullYear() === target.getFullYear() && previous.getMonth() === target.getMonth();
    } else {
      visible = previous.getFullYear() === target.getFullYear();
    }
    Calendar.cursor = target;
    if (!visible && Calendar.view !== "month" && Calendar.view !== "year") {
      Calendar.view = "month";
    }
  },

  navigate(direction) {
    const cursor = Calendar.cursor;
    if (Calendar.view === "day") cursor.setDate(cursor.getDate() + direction);
    else if (Calendar.view === "week") cursor.setDate(cursor.getDate() + 7 * direction);
    else if (Calendar.view === "month") cursor.setMonth(cursor.getMonth() + direction);
    else cursor.setFullYear(cursor.getFullYear() + direction);
    Calendar.render();
  },

  startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  },

  dateKey(date) {
    return date.getFullYear() + "-" + date.getMonth() + "-" + date.getDate();
  },

  monday(date) {
    const result = Calendar.startOfDay(date);
    const shift = (result.getDay() + 6) % 7;
    result.setDate(result.getDate() - shift);
    return result;
  },

  fmtTime(timestamp) {
    const date = new Date(timestamp * 1000);
    return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0");
  },

  preview(text) {
    return (text || "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/<u>|<\/u>/g, "")
      .replace(/\*\*|__|~~|\|\||`/g, "")
      .replace(/\\(.)/g, "$1")
      .replace(/\s+/g, " ")
      .trim() || "(медиа)";
  },

  groupPosts(posts) {
    const items = [];
    for (const post of posts) {
      const last = items[items.length - 1];
      if (post.grouped_id && last && last.post.grouped_id === post.grouped_id) {
        last.count += 1;
      } else {
        items.push({ post, count: 1 });
      }
    }
    return items;
  },

  postsOfDay(tab, date) {
    const key = Calendar.dateKey(date);
    return tab.posts.filter((post) => Calendar.dateKey(new Date(post.timestamp * 1000)) === key);
  },

  chipHtml(item) {
    const post = item.post;
    const visual = post.thumb
      ? '<img class="chip-thumb" src="' + esc(post.thumb) + '" alt="">'
      : post.has_media
        ? '<span class="chip-media">' + MEDIA_SVG + '</span>'
        : "";
    return visual +
      '<span class="chip-time">' + Calendar.fmtTime(post.timestamp) + '</span>' +
      '<span class="chip-text">' + esc(Calendar.preview(post.text)) + '</span>' +
      (item.count > 1 ? '<span class="chip-count">×' + item.count + '</span>' : "");
  },

  makeChip(item, tab) {
    const chip = document.createElement("div");
    chip.className = "post-chip";
    chip.draggable = true;
    chip.innerHTML = Calendar.chipHtml(item);
    chip.title = "Клик — редактировать, перетащите — перенести";
    chip.addEventListener("click", (event) => {
      event.stopPropagation();
      Editor.openEdit(tab, item.post);
    });
    chip.addEventListener("dragstart", (event) => {
      event.stopPropagation();
      chip.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-post", JSON.stringify({
        accountId: tab.accountId,
        chatId: tab.chatId,
        id: item.post.id,
        timestamp: item.post.timestamp,
      }));
    });
    chip.addEventListener("dragend", () => chip.classList.remove("dragging"));
    const remove = document.createElement("button");
    remove.className = "chip-delete";
    remove.title = "Удалить пост";
    remove.innerHTML = TRASH_SVG;
    remove.addEventListener("click", async (event) => {
      event.stopPropagation();
      await deleteScheduledPost(tab, item.post);
    });
    chip.appendChild(remove);
    return chip;
  },

  attachDropZone(element, tab, date, minuteOfDay) {
    element.addEventListener("dragover", (event) => {
      event.preventDefault();
      element.classList.add("drop-hover");
    });
    element.addEventListener("dragleave", () => element.classList.remove("drop-hover"));
    element.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      element.classList.remove("drop-hover");
      const postData = event.dataTransfer.getData("application/x-post");
      if (postData) {
        Calendar.handlePostDrop(JSON.parse(postData), date, minuteOfDay);
        return;
      }
      const files = Array.from(event.dataTransfer.files || []);
      if (files.length) Calendar.handleFilesDrop(tab, files, date, minuteOfDay);
    });
  },

  targetTimestamp(date, minuteOfDay, keepTimestamp) {
    const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (minuteOfDay !== null && minuteOfDay !== undefined) {
      target.setHours(Math.floor(minuteOfDay / 60), minuteOfDay % 60, 0, 0);
    } else if (keepTimestamp) {
      const source = new Date(keepTimestamp * 1000);
      target.setHours(source.getHours(), source.getMinutes(), source.getSeconds(), 0);
    } else {
      target.setHours(12, 0, 0, 0);
    }
    return Math.floor(target.getTime() / 1000);
  },

  handleFilesDrop(tab, files, date, minuteOfDay) {
    let accepted = files;
    if (files.length > 10) {
      accepted = files.slice(0, 10);
      toast("Можно прикрепить не более 10 файлов — лишние отброшены", "warning");
    }
    const when = new Date(Calendar.targetTimestamp(date, minuteOfDay, null) * 1000);
    Editor.openCreate(tab, { files: accepted, when });
  },

  async handlePostDrop(payload, date, minuteOfDay) {
    const timestamp = Calendar.targetTimestamp(date, minuteOfDay, minuteOfDay === null || minuteOfDay === undefined ? payload.timestamp : null);
    if (timestamp === payload.timestamp) return;
    if (timestamp <= Math.floor(Date.now() / 1000)) {
      toast("Нельзя перенести пост в прошлое", "warning");
      return;
    }
    try {
      await apiJson("/api/posts/reschedule", {
        account_id: payload.accountId,
        chat_id: payload.chatId,
        message_id: payload.id,
        timestamp,
      });
      toast("Пост перенесён на " + new Date(timestamp * 1000).toLocaleString("ru-RU"), "success");
      notifyChannelChanged(payload.accountId, payload.chatId);
      reloadActiveTab();
    } catch (err) {
      reportError(err);
    }
  },

  periodLabel() {
    const cursor = Calendar.cursor;
    if (Calendar.view === "day") {
      return cursor.getDate() + " " + MONTHS_GEN[cursor.getMonth()] + " " + cursor.getFullYear();
    }
    if (Calendar.view === "week") {
      const start = Calendar.monday(cursor);
      const end = new Date(start);
      end.setDate(end.getDate() + 6);
      return start.getDate() + " " + MONTHS_GEN[start.getMonth()] + " — " + end.getDate() + " " + MONTHS_GEN[end.getMonth()] + " " + end.getFullYear();
    }
    if (Calendar.view === "month") {
      return MONTHS_NOM[cursor.getMonth()] + " " + cursor.getFullYear();
    }
    return String(cursor.getFullYear());
  },

  render() {
    if (isGridsActive()) return;
    const tab = getActiveTab();
    const toolbar = document.getElementById("toolbar");
    const calendar = document.getElementById("calendar");
    const empty = document.getElementById("empty-state");
    const emptyText = document.getElementById("empty-text");
    document.querySelectorAll(".view-switch button").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === Calendar.view);
    });
    document.querySelectorAll("#precision-switch button").forEach((button) => {
      button.classList.toggle("active", parseInt(button.dataset.precision, 10) === Calendar.precision);
    });
    if (!tab) {
      toolbar.classList.add("hidden");
      calendar.classList.add("hidden");
      empty.classList.remove("hidden");
      emptyText.textContent = !State.configured
        ? "Укажите API_ID/API_HASH и добавьте аккаунт"
        : State.accounts.length
          ? (State.openOnDoubleClick
            ? "Дважды кликните по чату слева, чтобы открыть календарь"
            : "Кликните по чату слева, чтобы открыть календарь")
          : "Добавьте аккаунт Telegram кнопкой «+»";
      Calendar.renderHours(null);
      return;
    }
    toolbar.classList.remove("hidden");
    calendar.classList.remove("hidden");
    empty.classList.add("hidden");
    document.getElementById("period-label").textContent = Calendar.periodLabel();
    calendar.innerHTML = "";
    if (Calendar.view === "day") Calendar.renderDay(calendar, tab);
    else if (Calendar.view === "week") Calendar.renderWeek(calendar, tab);
    else if (Calendar.view === "month") Calendar.renderMonth(calendar, tab);
    else Calendar.renderYear(calendar, tab);
    Calendar.renderHours(tab);
  },

  renderDay(container, tab) {
    const wrap = document.createElement("div");
    wrap.className = "day-view";
    const date = Calendar.startOfDay(Calendar.cursor);
    const head = document.createElement("div");
    head.className = "day-head";
    head.textContent = Calendar.periodLabel();
    wrap.appendChild(head);
    const items = Calendar.groupPosts(Calendar.postsOfDay(tab, date));
    if (!items.length) {
      const hint = document.createElement("div");
      hint.className = "day-hint";
      hint.textContent = "Нет постов на этот день. Перетащите файлы сюда или кликните по часу справа.";
      wrap.appendChild(hint);
    }
    for (const item of items) {
      wrap.appendChild(Calendar.makeChip(item, tab));
    }
    const createBtn = document.createElement("button");
    createBtn.className = "btn btn-ghost";
    createBtn.style.alignSelf = "flex-start";
    createBtn.style.marginTop = "8px";
    createBtn.textContent = "Создать пост";
    createBtn.addEventListener("click", () => {
      Editor.openCreate(tab, { when: new Date(Calendar.targetTimestamp(date, null, null) * 1000) });
    });
    wrap.appendChild(createBtn);
    Calendar.attachDropZone(wrap, tab, date, null);
    container.appendChild(wrap);
  },

  renderWeek(container, tab) {
    const wrap = document.createElement("div");
    wrap.className = "week-view";
    const start = Calendar.monday(Calendar.cursor);
    const todayKey = Calendar.dateKey(new Date());
    for (let index = 0; index < 7; index += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      const column = document.createElement("div");
      column.className = "week-col" + (Calendar.dateKey(date) === todayKey ? " today" : "");
      const head = document.createElement("div");
      head.className = "week-col-head";
      head.innerHTML = WEEKDAYS_SHORT[index] + "<b>" + date.getDate() + "</b>";
      head.title = "Открыть вид «День»";
      head.addEventListener("click", () => {
        Calendar.cursor = date;
        Calendar.view = "day";
        localStorage.setItem("tp_view", "day");
        Calendar.render();
      });
      const body = document.createElement("div");
      body.className = "week-col-body";
      for (const item of Calendar.groupPosts(Calendar.postsOfDay(tab, date))) {
        body.appendChild(Calendar.makeChip(item, tab));
      }
      Calendar.attachDropZone(body, tab, date, null);
      column.appendChild(head);
      column.appendChild(body);
      wrap.appendChild(column);
    }
    container.appendChild(wrap);
  },

  renderMonth(container, tab) {
    const wrap = document.createElement("div");
    wrap.className = "month-view";
    const weekdays = document.createElement("div");
    weekdays.className = "month-weekdays";
    weekdays.innerHTML = WEEKDAYS_SHORT.map((day) => "<span>" + day + "</span>").join("");
    wrap.appendChild(weekdays);
    const grid = document.createElement("div");
    grid.className = "month-grid";
    const first = new Date(Calendar.cursor.getFullYear(), Calendar.cursor.getMonth(), 1);
    const start = Calendar.monday(first);
    const todayKey = Calendar.dateKey(new Date());
    const month = Calendar.cursor.getMonth();
    for (let index = 0; index < 42; index += 1) {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      const cell = document.createElement("div");
      cell.className = "month-cell" +
        (date.getMonth() !== month ? " other" : "") +
        (Calendar.dateKey(date) === todayKey ? " today" : "") +
        (Calendar.dateKey(date) === Calendar.dateKey(Calendar.cursor) ? " selected" : "");
      const num = document.createElement("div");
      num.className = "cell-num";
      num.textContent = date.getDate();
      cell.appendChild(num);
      const items = Calendar.groupPosts(Calendar.postsOfDay(tab, date));
      const limit = 3;
      items.slice(0, limit).forEach((item) => cell.appendChild(Calendar.makeChip(item, tab)));
      if (items.length > limit) {
        const more = document.createElement("div");
        more.className = "month-more";
        more.textContent = "+" + (items.length - limit) + " ещё";
        cell.appendChild(more);
      }
      cell.title = "Клик — выбрать день для шкалы справа";
      cell.addEventListener("click", () => {
        Calendar.cursor = date;
        grid.querySelectorAll(".month-cell.selected").forEach((item) => item.classList.remove("selected"));
        cell.classList.add("selected");
        Calendar.renderHours(tab);
      });
      Calendar.attachDropZone(cell, tab, date, null);
      grid.appendChild(cell);
    }
    wrap.appendChild(grid);
    container.appendChild(wrap);
  },

  renderYear(container, tab) {
    const wrap = document.createElement("div");
    wrap.className = "year-view";
    const year = Calendar.cursor.getFullYear();
    const postDays = new Set(tab.posts.map((post) => Calendar.dateKey(new Date(post.timestamp * 1000))));
    const todayKey = Calendar.dateKey(new Date());
    for (let month = 0; month < 12; month += 1) {
      const mini = document.createElement("div");
      mini.className = "mini-month";
      const title = document.createElement("div");
      title.className = "mini-title";
      title.textContent = MONTHS_NOM[month];
      mini.appendChild(title);
      const grid = document.createElement("div");
      grid.className = "mini-grid";
      const first = new Date(year, month, 1);
      const start = Calendar.monday(first);
      const daysInMonth = new Date(year, month + 1, 0).getDate();
      const cells = Math.ceil(((first.getDay() + 6) % 7 + daysInMonth) / 7) * 7;
      for (let index = 0; index < cells; index += 1) {
        const date = new Date(start);
        date.setDate(start.getDate() + index);
        const cell = document.createElement("div");
        const inMonth = date.getMonth() === month;
        cell.className = "mini-day" +
          (!inMonth ? " other" : "") +
          (Calendar.dateKey(date) === todayKey ? " today" : "") +
          (inMonth && postDays.has(Calendar.dateKey(date)) ? " has-posts" : "");
        cell.textContent = date.getDate();
        if (inMonth) {
          cell.addEventListener("click", () => {
            Calendar.cursor = date;
            Calendar.view = "day";
            localStorage.setItem("tp_view", "day");
            Calendar.render();
          });
        }
        grid.appendChild(cell);
      }
      mini.appendChild(grid);
      wrap.appendChild(mini);
    }
    container.appendChild(wrap);
  },

  fmtMinute(minute) {
    return String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
  },

  renderHours(tab) {
    const list = document.getElementById("hours-list");
    const title = document.getElementById("hours-title");
    list.innerHTML = "";
    const date = Calendar.startOfDay(Calendar.cursor);
    title.textContent = "Шкала дня — " + date.getDate() + " " + MONTHS_GEN[date.getMonth()];
    if (!tab) {
      list.innerHTML = '<div class="hours-empty">Откройте чат, чтобы увидеть шкалу дня</div>';
      return;
    }
    const posts = Calendar.postsOfDay(tab, date);
    const step = Calendar.precision;
    const columns = Math.max(1, Math.round(60 / step));
    const minuteOf = (post) => {
      const postDate = new Date(post.timestamp * 1000);
      return postDate.getHours() * 60 + postDate.getMinutes();
    };
    for (let hour = 0; hour < 24; hour += 1) {
      const row = document.createElement("div");
      row.className = "hour-row";
      const label = document.createElement("div");
      label.className = "hour-label";
      label.textContent = String(hour).padStart(2, "0") + ":00";
      const grid = document.createElement("div");
      grid.className = "hour-grid" + (columns > 1 ? " split" : "");
      grid.style.gridTemplateColumns = "repeat(" + columns + ", minmax(0, 1fr))";
      for (let column = 0; column < columns; column += 1) {
        const start = hour * 60 + column * step;
        const cell = document.createElement("div");
        cell.className = "hour-cell";
        cell.title = "Создать пост или перенести на " + Calendar.fmtMinute(start);
        if (columns > 1) {
          const cellLabel = document.createElement("div");
          cellLabel.className = "hour-cell-label";
          cellLabel.textContent = String(start % 60).padStart(2, "0");
          cell.appendChild(cellLabel);
        }
        const holder = document.createElement("div");
        holder.className = "hour-posts";
        const inCell = posts.filter((post) => {
          const value = minuteOf(post);
          return value >= start && value < start + step;
        });
        for (const item of Calendar.groupPosts(inCell)) {
          holder.appendChild(Calendar.makeChip(item, tab));
        }
        cell.appendChild(holder);
        cell.addEventListener("click", () => {
          Editor.openCreate(tab, { when: new Date(Calendar.targetTimestamp(date, start, null) * 1000) });
        });
        Calendar.attachDropZone(cell, tab, date, start);
        grid.appendChild(cell);
      }
      row.appendChild(label);
      row.appendChild(grid);
      list.appendChild(row);
    }
  },
};
