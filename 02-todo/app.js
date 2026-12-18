// ── Состояние приложения ────────────────────────────────
// Массив задач. Каждая задача — объект: { id, text, done }
const STORAGE_KEY = "todos-v1";
const THEME_KEY = "todo-theme";

let todos = loadTodos();
let currentFilter = "all"; // "all" | "active" | "done"
let theme = loadTheme(); // "dark" | "light"

// ── Ссылки на элементы страницы ─────────────────────────
const form = document.getElementById("todoForm");
const addBtn = document.getElementById("addBtn");
const input = document.getElementById("todoInput");
const dueInput = document.getElementById("dueInput");
const list = document.getElementById("todoList");
const emptyState = document.getElementById("emptyState");
const remainingBadge = document.getElementById("remainingBadge");
const totalCount = document.getElementById("totalCount");
const clearDoneBtn = document.getElementById("clearDoneBtn");
const filterButtons = document.querySelectorAll(".filter-btn");
const themeToggle = document.getElementById("themeToggle");

// ── Старт ───────────────────────────────────────────────
render();
applyTheme();

// ── События ─────────────────────────────────────────────

// Добавление задачи
function addTodo() {
  const text = input.value.trim();
  if (text === "") return; // пустые задачи не добавляем

  todos.push({
    id: Date.now() + Math.random(),
    text,
    done: false,
    due: dueInput.value || null, // "YYYY-MM-DDTHH:mm" или null
  });

  input.value = "";
  dueInput.value = "";
  input.focus();
  saveTodos();
  render();
}

// Клик по «Добавить» или Enter в поле ввода.
// Не полагаемся на отправку <form>: встроенное превью OpenCode
// блокирует её в песочнице, поэтому ловим события вручную.
addBtn.addEventListener("click", addTodo);

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    addTodo();
  }
});

// На всякий случай гасим обычную отправку формы
form.addEventListener("submit", (event) => event.preventDefault());

// Переключение фильтра
filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    currentFilter = btn.dataset.filter;
    filterButtons.forEach((b) => b.classList.toggle("active", b === btn));
    render();
  });
});

// Удалить все выполненные
clearDoneBtn.addEventListener("click", () => {
  todos = todos.filter((todo) => !todo.done);
  saveTodos();
  render();
});

// Клики внутри списка: чекбокс и кнопка удаления
list.addEventListener("click", (event) => {
  const item = event.target.closest(".todo-item");
  if (!item) return;

  const id = Number(item.dataset.id);

  // Клик по бейджу срока или «+ добавить срок» — правим дедлайн
  const dueTrigger = event.target.closest(".todo-due, .add-due-btn");
  if (dueTrigger) {
    startDueEditing(dueTrigger);
    return;
  }

  if (event.target.classList.contains("todo-check")) {
    const todo = todos.find((t) => t.id === id);
    if (todo) {
      todo.done = event.target.checked;
      saveTodos();
      render();
    }
  }

  if (event.target.classList.contains("delete-btn")) {
    todos = todos.filter((t) => t.id !== id);
    saveTodos();
    render();
  }
});

// Переключатель темы
themeToggle.addEventListener("click", () => {
  theme = theme === "light" ? "dark" : "light";
  saveTheme();
  applyTheme();
});

// Редактирование текста задачи — двойной клик по тексту
list.addEventListener("dblclick", (event) => {
  const textEl = event.target.closest(".todo-text");
  if (textEl) startEditing(textEl);
});

function startEditing(textEl) {
  const item = textEl.closest(".todo-item");
  const todo = todos.find((t) => t.id === Number(item.dataset.id));
  if (!todo) return;

  // Вместо текста временно показываем поле ввода
  const editor = document.createElement("input");
  editor.type = "text";
  editor.className = "edit-input";
  editor.value = todo.text;
  editor.maxLength = 120;
  editor.setAttribute("aria-label", "Редактировать задачу");

  textEl.replaceWith(editor);
  editor.focus();
  editor.select();

  // finish() защищён флагом: Enter вызывает и keydown, и blur
  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;

    if (save) {
      const newText = editor.value.trim();
      if (newText !== "" && newText !== todo.text) {
        todo.text = newText;
        saveTodos();
      }
    }
    render(); // возвращает список к обычному виду
  };

  editor.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true); // сохранить
    }
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false); // отменить
    }
  });

  editor.addEventListener("blur", () => finish(true)); // клик мимо — сохранить
}

// Редактирование срока: клик по бейджу или кнопке «+ добавить срок».
// Пустое значение = убрать срок.
function startDueEditing(trigger) {
  const item = trigger.closest(".todo-item");
  const todo = todos.find((t) => t.id === Number(item.dataset.id));
  if (!todo) return;

  const editor = document.createElement("input");
  editor.type = "datetime-local";
  editor.className = "edit-input";
  editor.value = todo.due || "";
  editor.setAttribute("aria-label", "Срок сдачи");

  trigger.replaceWith(editor);
  editor.focus();

  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;

    if (save) {
      todo.due = editor.value || null; // очистил поле — срок убран
      saveTodos();
    }
    render();
  };

  editor.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  });

  editor.addEventListener("blur", () => finish(true));
}

// ── Дедлайны: грубый обратный отсчёт ───────────────────
// Только дни и часы: "остался 1 день", "осталось 14 часов".

function plural(n, one, few, many) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

function describeDeadline(dueValue) {
  const diff = new Date(dueValue).getTime() - Date.now();
  const abs = Math.abs(diff);
  const totalHours = Math.floor(abs / 3600000);
  const days = Math.floor(totalHours / 24);

  if (diff <= 0) {
    if (totalHours < 1) return { text: "⚠ срок истёк", level: "overdue" };
    if (days >= 1) {
      return {
        text: `⚠ просрочено на ${days} ${plural(days, "день", "дня", "дней")}`,
        level: "overdue",
      };
    }
    return {
      text: `⚠ просрочено на ${totalHours} ${plural(totalHours, "час", "часа", "часов")}`,
      level: "overdue",
    };
  }

  if (totalHours < 1) return { text: "⏳ осталось меньше часа", level: "soon" };

  if (days >= 1) {
    const verb = days === 1 ? "остался" : "осталось";
    return {
      text: `⏳ ${verb} ${days} ${plural(days, "день", "дня", "дней")}`,
      level: days <= 1 ? "soon" : "normal",
    };
  }

  const verb = totalHours === 1 ? "остался" : "осталось";
  return {
    text: `⏳ ${verb} ${totalHours} ${plural(totalHours, "час", "часа", "часов")}`,
    level: "soon",
  };
}

function formatDueDate(value) {
  const d = new Date(value);
  const date = d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${date}, ${time}`;
}

// Раз в 30 секунд обновляем только тексты бейджей (список не пересобираем,
// чтобы не мешать открытому полю редактирования).
function refreshCountdowns() {
  document.querySelectorAll('.todo-due[data-active="1"]').forEach((el) => {
    const info = describeDeadline(el.dataset.due);
    el.textContent = info.text;
    el.classList.remove("soon", "overdue");
    if (info.level !== "normal") el.classList.add(info.level);
  });
}

setInterval(refreshCountdowns, 30000);

// ── Тема ────────────────────────────────────────────────

function applyTheme() {
  // Тема живёт в атрибуте <html data-theme="...">, а цвета — в CSS-переменных
  document.documentElement.dataset.theme = theme;

  const isLight = theme === "light";
  const label = isLight ? "Включить тёмную тему" : "Включить светлую тему";
  themeToggle.textContent = isLight ? "🌙" : "☀️";
  themeToggle.title = label;
  themeToggle.setAttribute("aria-label", label);
}

function saveTheme() {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* хранилище недоступно — тема не запомнится, но переключение работает */
  }
}

function loadTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

// ── Отрисовка ───────────────────────────────────────────

function render() {
  // 1. Отбираем задачи по фильтру
  const visible = todos.filter((todo) => {
    if (currentFilter === "active") return !todo.done;
    if (currentFilter === "done") return todo.done;
    return true;
  });

  // 2. Пересобираем список
  list.innerHTML = "";

  visible.forEach((todo) => {
    const li = document.createElement("li");
    li.className = "todo-item" + (todo.done ? " done" : "");
    li.dataset.id = todo.id;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "todo-check";
    checkbox.checked = todo.done;
    checkbox.setAttribute("aria-label", "Отметить задачу: " + todo.text);

    const text = document.createElement("span");
    text.className = "todo-text";
    text.textContent = todo.text; // textContent, а не innerHTML — безопасно
    text.title = "Двойной клик — редактировать";

    // Текст + строка срока в отдельной колонке
    const body = document.createElement("div");
    body.className = "todo-body";
    body.appendChild(text);

    if (todo.due) {
      const due = document.createElement("span");
      due.className = "todo-due";
      due.dataset.due = todo.due;

      if (todo.done) {
        // Для выполненных — просто дата, без отсчёта
        due.dataset.active = "0";
        due.textContent = "срок: " + formatDueDate(todo.due);
        due.title = "Срок сдачи. Клик — изменить";
      } else {
        const info = describeDeadline(todo.due);
        due.dataset.active = "1";
        due.textContent = info.text;
        if (info.level !== "normal") due.classList.add(info.level);
        due.title = "Срок: " + formatDueDate(todo.due) + ". Клик — изменить";
      }
      body.appendChild(due);
    } else if (!todo.done) {
      const addDue = document.createElement("button");
      addDue.type = "button";
      addDue.className = "add-due-btn";
      addDue.textContent = "+ добавить срок";
      addDue.title = "Указать дату сдачи";
      body.appendChild(addDue);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "delete-btn";
    del.textContent = "×";
    del.title = "Удалить";
    del.setAttribute("aria-label", "Удалить задачу: " + todo.text);

    li.append(checkbox, body, del);
    list.appendChild(li);
  });

  // 3. Пустое состояние
  emptyState.classList.toggle("hidden", visible.length > 0);
  if (visible.length === 0) {
    emptyState.textContent =
      todos.length === 0
        ? "Пока пусто. Добавь первое дело 👆"
        : "В этом фильтре задач нет";
  }

  // 4. Счётчики
  const activeCount = todos.filter((t) => !t.done).length;
  remainingBadge.textContent = activeCount + " активных";
  totalCount.textContent = "Всего: " + todos.length;
}

// ── Сохранение в браузере ───────────────────────────────

function saveTodos() {
  // try/catch: в песочнице превью localStorage может быть недоступен —
  // тогда задачи просто живут в памяти до перезагрузки страницы.
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(todos));
  } catch {
    /* хранилище недоступно — работаем без него */
  }
}

function loadTodos() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
