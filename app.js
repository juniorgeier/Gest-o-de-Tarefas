const STATUS = ["Pendente", "Em andamento", "Concluído"];

const monthSelect = document.getElementById("monthSelect");
const newMonthButton = document.getElementById("newMonthButton");
const addTaskForm = document.getElementById("addTaskForm");
const taskDescriptionInput = document.getElementById("taskDescriptionInput");
const taskSectorInput = document.getElementById("taskSectorInput");
const taskNotesInput = document.getElementById("taskNotesInput");
const tasksContainer = document.getElementById("tasksContainer");
const taskTemplate = document.getElementById("taskTemplate");
const pendingCount = document.getElementById("pendingCount");
const inProgressCount = document.getElementById("inProgressCount");
const doneCount = document.getElementById("doneCount");
const summaryCards = document.querySelectorAll("[data-status-filter]");

let months = [];
let activeMonth = "";
let activeStatusFilter = "";
let currentTasks = [];
let taskRequest = null;
let monthListRequest = 0;
let selectionVersion = 0;
let taskLoadState = "loading";
const pendingEdits = new Set();
const pendingStatuses = new Map();

const monthLabel = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric"
});

function formatMonthKey(key) {
  const [year, month] = key.split("-").map(Number);
  return monthLabel.format(new Date(year, month - 1, 1));
}

async function apiGet(url, signal) {
  const response = await fetch(url, { cache: "no-store", signal });
  if (!response.ok) throw new Error(`Falha na API (${response.status})`);
  return response.json();
}

async function apiPost(url, body = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || `Falha na API (${response.status})`);
  }
  return response.json();
}

async function apiPatch(url, body) {
  const response = await fetch(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erro ao atualizar");
  }
  return response.json();
}

async function apiDelete(url) {
  const response = await fetch(url, { method: "DELETE" });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erro ao remover");
  }
  return response.json();
}

function renderMonthOptions() {
  monthSelect.innerHTML = "";
  for (const key of months) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = formatMonthKey(key);
    monthSelect.appendChild(option);
  }
  if (months.length > 0) {
    monthSelect.value = activeMonth;
  }
}

function renderSummary(tasks) {
  const summary = tasks.reduce(
    (acc, task) => {
      if (task.status === STATUS[0]) acc.pending += 1;
      if (task.status === STATUS[1]) acc.inProgress += 1;
      if (task.status === STATUS[2]) acc.done += 1;
      return acc;
    },
    { pending: 0, inProgress: 0, done: 0 }
  );
  pendingCount.textContent = String(summary.pending);
  inProgressCount.textContent = String(summary.inProgress);
  doneCount.textContent = String(summary.done);
}

function renderSummaryFilter() {
  for (const card of summaryCards) {
    const isActive = card.dataset.statusFilter === activeStatusFilter;
    card.classList.toggle("active", isActive);
    card.setAttribute("aria-pressed", String(isActive));
  }
}

function getVisibleTasks(tasks) {
  if (!activeStatusFilter) return tasks;
  return tasks.filter((task) => task.status === activeStatusFilter);
}

function renderTasks(tasks, month) {
  tasksContainer.innerHTML = "";

  if (tasks.length === 0) {
    const emptyMessage = document.createElement("li");
    emptyMessage.className = "empty-tasks";
    emptyMessage.textContent = activeStatusFilter
      ? `Nenhuma tarefa com status "${activeStatusFilter}" neste mês.`
      : "Nenhuma tarefa cadastrada neste mês.";
    tasksContainer.appendChild(emptyMessage);
    return;
  }

  for (const task of tasks) {
    const node = taskTemplate.content.cloneNode(true);
    const title = node.querySelector(".task-title");
    const meta = node.querySelector(".task-meta");
    const statusSelect = node.querySelector(".status-select");
    const removeButton = node.querySelector(".remove-task-button");
    const notesInput = node.querySelector(".notes-input");
    const saveNotesButton = node.querySelector(".save-notes-button");

    title.textContent = `${task.id}. ${task.atividade}`;
    const notes = task.observacoes?.trim();
    meta.textContent = notes
      ? `Setor: ${task.setor || "Não informado"} | Observações: ${notes}`
      : `Setor: ${task.setor || "Não informado"}`;
    notesInput.value = task.observacoes || "";
    statusSelect.value = task.status;
    statusSelect.dataset.status = task.status;

    const notesKey = `${month}:${task.id}:notes`;
    const statusKey = `${month}:${task.id}:status`;
    saveNotesButton.disabled = pendingEdits.has(notesKey);
    statusSelect.disabled = pendingStatuses.has(statusKey);
    statusSelect.dataset.taskId = String(task.id);

    const saveNotes = async () => {
      if (pendingEdits.has(notesKey) || activeMonth !== month) return;
      const observacoes = notesInput.value.trim();
      pendingEdits.add(notesKey);
      saveNotesButton.disabled = true;
      try {
        await apiPatch("/api/tasks/notes", {
          month,
          taskId: task.id,
          observacoes
        });
      } catch (error) {
        if (activeMonth === month) alert(error.message);
      } finally {
        pendingEdits.delete(notesKey);
        if (activeMonth === month) await loadAndRenderTasks(month);
      }
    };

    saveNotesButton.addEventListener("click", saveNotes);
    notesInput.addEventListener("keydown", async (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        await saveNotes();
      }
    });

    statusSelect.addEventListener("change", async (event) => {
      if (pendingStatuses.has(statusKey) || activeMonth !== month) return;
      const status = event.target.value;
      const previousStatus = task.status;
      if (status === previousStatus) return;

      pendingStatuses.set(statusKey, status);
      updateVisibleStatus(month, task.id, status);
      let saveError;
      try {
        await apiPatch("/api/tasks/status", { month, taskId: task.id, status });
      } catch (error) {
        saveError = error;
      } finally {
        pendingStatuses.delete(statusKey);
        if (activeMonth === month) {
          if (taskLoadState === "loading") {
            // A request from navigation may have read the pre-save state.
            await loadAndRenderTasks(month);
          } else if (taskLoadState === "ready") {
            updateVisibleStatus(month, task.id, saveError ? previousStatus : status);
          }
          if (saveError && activeMonth === month) alert(saveError.message);
        }
      }
    });

    removeButton.addEventListener("click", async () => {
      const confirmed = window.confirm(
        `Confirma a exclusão da tarefa \"${task.atividade}\"?\n\nEssa ação remove a tarefa também dos próximos meses.`
      );
      if (!confirmed) return;

      try {
        await apiDelete(`/api/base-tasks/${task.id}`);
        await loadAndRenderTasks(activeMonth);
      } catch (error) {
        alert(error.message);
      }
    });

    tasksContainer.appendChild(node);
  }
}

function updateVisibleStatus(month, taskId, status) {
  if (activeMonth !== month || taskLoadState !== "ready") return;
  const task = currentTasks.find((item) => item.id === taskId);
  if (!task) return;
  const visibilityChanged = activeStatusFilter &&
    ((task.status === activeStatusFilter) !== (status === activeStatusFilter));
  task.status = status;
  renderSummary(currentTasks);
  if (visibilityChanged) {
    renderTasks(getVisibleTasks(currentTasks), month);
    return;
  }
  const select = Array.from(tasksContainer.querySelectorAll(".status-select"))
    .find((item) => item.dataset.taskId === String(taskId));
  if (select) {
    select.value = status;
    select.dataset.status = status;
    select.disabled = pendingStatuses.has(`${month}:${taskId}:status`);
  }
}

function renderPage() {
  renderSummaryFilter();
  const ready = taskLoadState === "ready";
  tasksContainer.setAttribute("aria-busy", String(taskLoadState === "loading"));
  for (const card of summaryCards) card.disabled = !ready;
  if (!ready) {
    for (const count of [pendingCount, inProgressCount, doneCount]) count.textContent = "—";
    const message = document.createElement("li");
    message.className = "empty-tasks";
    message.setAttribute("role", "status");
    message.textContent = taskLoadState === "loading"
      ? "Carregando tarefas do mês…"
      : "Não foi possível carregar as tarefas deste mês. Troque de mês ou recarregue a página.";
    tasksContainer.replaceChildren(message);
    return;
  }
  renderSummary(currentTasks);
  renderTasks(getVisibleTasks(currentTasks), activeMonth);
}

async function loadMonths() {
  const request = ++monthListRequest;
  const data = await apiGet("/api/months");
  if (request !== monthListRequest) return false;
  months = data.months || [];
  renderMonthOptions();
  if (!months.includes(activeMonth)) {
    const reference = data.referenceMonth;
    const month = months.includes(reference) ? reference : (months[0] || "");
    await selectMonth(month);
  }
  return true;
}

async function selectMonth(month) {
  if (month !== activeMonth) {
    selectionVersion += 1;
    activeMonth = month;
    activeStatusFilter = "";
    currentTasks = [];
  }
  monthSelect.value = month;
  await loadAndRenderTasks(month);
}

async function loadAndRenderTasks(month) {
  if (month !== activeMonth) return;
  taskRequest?.abort();
  const request = new AbortController();
  taskRequest = request;
  taskLoadState = month ? "loading" : "ready";
  renderPage();
  if (!month) return;
  try {
    const data = await apiGet(`/api/tasks?month=${encodeURIComponent(month)}`, request.signal);
    // The same month can be selected again before its earlier request finishes.
    if (taskRequest !== request || activeMonth !== month) return;
    if (data.month !== month || !Array.isArray(data.tasks)) throw new Error("Resposta inválida para o mês");
    currentTasks = data.tasks.map((task) => {
      const status = pendingStatuses.get(`${month}:${task.id}:status`);
      return status ? { ...task, status } : task;
    });
    taskLoadState = "ready";
    renderPage();
  } catch (error) {
    if (taskRequest !== request || activeMonth !== month || error.name === "AbortError") return;
    console.error(error);
    currentTasks = [];
    taskLoadState = "error";
    renderPage();
  }
}

async function init() {
  renderPage();
  monthSelect.addEventListener("change", (event) => selectMonth(event.target.value));

  newMonthButton.addEventListener("click", async () => {
    const previousSelection = selectionVersion;
    newMonthButton.disabled = true;
    try {
      const { month } = await apiPost("/api/months/next");
      await loadMonths();
      if (selectionVersion === previousSelection && months.includes(month)) await selectMonth(month);
    } catch (error) {
      alert(error.message);
    } finally {
      newMonthButton.disabled = false;
    }
  });

  for (const card of summaryCards) {
    card.addEventListener("click", () => {
      const selectedStatus = card.dataset.statusFilter;
      activeStatusFilter = activeStatusFilter === selectedStatus ? "" : selectedStatus;
      renderPage();
    });
  }

  addTaskForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const atividade = taskDescriptionInput.value.trim();
    const setor = taskSectorInput.value.trim();
    const observacoes = taskNotesInput.value.trim();

    if (!atividade || !setor) {
      alert("Preencha descrição e setor.");
      return;
    }

    try {
      await apiPost("/api/base-tasks", { atividade, setor, observacoes });
      addTaskForm.reset();
      await loadAndRenderTasks(activeMonth);
    } catch (error) {
      alert(error.message);
    }
  });

  await loadMonths();
}

init().catch((error) => {
  console.error(error);
  tasksContainer.innerHTML = "<li>Erro ao iniciar o app. Verifique se o servidor está ativo.</li>";
});
