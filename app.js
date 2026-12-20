const DB_NAME = "mockly-exams";
const STORE = "exams";
const app = document.querySelector("#app");
const toast = document.querySelector("#toast");
const accountControls = document.querySelector("#account-controls");

let supabaseClient;
let currentUser = null;
let screen = { name: "home" };
let createState = null;
let activeAttempt = null;
let toastTimer;
let authMode = "signin";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const newId = () => crypto.randomUUID();
const average = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const formatDate = (value) => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const getPassingScore = (exam) => {
  const score = Number(exam.passingScore ?? 62);
  return Number.isFinite(score) && score >= 0 && score <= 100 ? score : 62;
};
const getRequiredCorrect = (questionCount, passScore) => Math.ceil(questionCount * passScore / 100);

function allExams() {
  return supabaseClient.from("exams")
    .select("data")
    .eq("user_id", currentUser.id)
    .order("created_at", { ascending: false })
    .then(({ data, error }) => {
      if (error) throw error;
      return data.map((row) => row.data).sort((a, b) => b.createdAt - a.createdAt);
    });
}

async function saveExam(exam) {
  const { error } = await supabaseClient.from("exams").upsert({
    id: exam.id,
    user_id: currentUser.id,
    name: exam.name,
    data: exam,
    created_at: new Date(exam.createdAt).toISOString()
  }, { onConflict: "id" });
  if (error) throw error;
  return exam;
}

function openLegacyDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME);
    request.onsuccess = () => {
      const legacyDb = request.result;
      if (!legacyDb.objectStoreNames.contains(STORE)) {
        legacyDb.close();
        resolve([]);
        return;
      }
      const read = legacyDb.transaction(STORE, "readonly").objectStore(STORE).getAll();
      read.onsuccess = () => {
        legacyDb.close();
        resolve(read.result);
      };
      read.onerror = () => {
        legacyDb.close();
        reject(read.error);
      };
    };
    request.onerror = () => reject(request.error);
  });
}

async function importLegacyExams() {
  const exams = await openLegacyDatabase();
  if (!exams.length) return notify("No exams were found in this browser.");
  if (!window.confirm(`Upload ${exams.length} exam${exams.length === 1 ? "" : "s"} from this browser to your Supabase account?`)) return;
  const rows = exams.map((exam) => ({
    id: exam.id,
    user_id: currentUser.id,
    name: exam.name,
    data: exam,
    created_at: new Date(exam.createdAt).toISOString()
  }));
  const { error } = await supabaseClient.from("exams").upsert(rows, { onConflict: "id" });
  if (error) throw error;
  notify(`${exams.length} exam${exams.length === 1 ? "" : "s"} imported. The originals remain in this browser.`);
  await renderHome();
}

function renderAccountControls() {
  accountControls.innerHTML = currentUser
    ? `<span class="storage-badge"><span class="status-dot"></span>${escapeHtml(currentUser.email)}</span><button class="button button-quiet" data-action="sign-out">Sign out</button>`
    : "";
}

function renderAuth() {
  accountControls.innerHTML = "";
  app.innerHTML = `
    <div class="page-heading"><div><div class="eyebrow">Your study space</div><h1>Practice with purpose.</h1><p class="subheading">Sign in to access your exams from any device.</p></div></div>
    <section class="panel form-panel auth-panel">
      <div class="form-section"><h2>${authMode === "signin" ? "Sign in" : "Create your account"}</h2><p class="field-hint">Your exam data is saved to your private Supabase account.</p></div>
      <form id="auth-form">
        <label class="field"><span>Email</span><input id="auth-email" type="email" autocomplete="email" required></label>
        <label class="field"><span>Password</span><input id="auth-password" type="password" autocomplete="${authMode === "signin" ? "current-password" : "new-password"}" minlength="6" required></label>
        <p id="auth-message" class="auth-message" role="status"></p>
        <div class="form-actions"><button class="button button-primary" type="submit">${authMode === "signin" ? "Sign in" : "Create account"}</button><button class="button button-quiet" type="button" data-action="toggle-auth">${authMode === "signin" ? "Create an account" : "I already have an account"}</button></div>
      </form>
    </section>`;
}

async function handleAuth(event) {
  event.preventDefault();
  const email = document.querySelector("#auth-email").value.trim();
  const password = document.querySelector("#auth-password").value;
  const message = document.querySelector("#auth-message");
  message.textContent = "";
  const { data, error } = authMode === "signin"
    ? await supabaseClient.auth.signInWithPassword({ email, password })
    : await supabaseClient.auth.signUp({ email, password });
  if (error) {
    message.textContent = error.message;
    return;
  }
  if (authMode === "signup" && !data.session) {
    message.textContent = "Account created. Check your email to confirm it, then sign in.";
  }
}

function notify(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2800);
}

function setScreen(name, data = {}) {
  screen = { name, ...data };
  window.scrollTo(0, 0);
  render().catch((error) => {
    console.error(error);
    app.innerHTML = `<section class="empty-state"><div class="empty-art">!</div><h2>Couldn't load this page</h2><p>${escapeHtml(error.message || "An unexpected error occurred.")}</p><button class="button button-secondary" data-action="home">Back to dashboard</button></section>`;
  });
}

async function render() {
  if (!currentUser) return renderAuth();
  if (screen.name === "home") return renderHome();
  if (screen.name === "create") return renderCreate();
  if (screen.name === "create-photos") return renderCreatePhotos();
  if (screen.name === "exam") return renderExamDashboard(screen.examId);
  if (screen.name === "set-coverage") return renderSetCoverage(screen.examId, screen.setId);
  if (screen.name === "run") return renderRun();
  if (screen.name === "result") return renderResult(screen.examId, screen.attemptId);
  if (screen.name === "review") return renderReview(screen.examId, screen.attemptId);
  if (screen.name === "marked-review") return renderMarkedReview();
}

async function renderHome() {
  const exams = await allExams();
  if (!exams.length) {
    app.innerHTML = `
      <div class="page-heading"><div><div class="eyebrow">Your study space</div><h1>Practice with purpose.</h1><p class="subheading">Build a question bank, generate balanced exam sets, and see how your scores improve.</p></div></div>
      <section class="empty-state"><div class="empty-art">✦</div><h2>Your exam library is ready</h2><p>Create your first exam by importing a spreadsheet. Your questions, sets, and results are saved to your Supabase account.</p><button class="button button-primary" data-action="create"><span class="plus">+</span> Create your first exam</button><button class="button button-secondary" data-action="import-local">Import exams from this device</button></section>`;
    return;
  }
  app.innerHTML = `
    <div class="page-heading"><div><div class="eyebrow">Your study space</div><h1>Welcome back.</h1><p class="subheading">Choose an exam to review your progress or continue practicing.</p></div><div class="heading-actions"><button class="button button-secondary" data-action="import-local">Import from this device</button><button class="button button-primary" data-action="create"><span class="plus">+</span> Create new exam</button></div></div>
    <div class="section-label"><h2>Your exams</h2><span class="muted">${exams.length} ${exams.length === 1 ? "exam" : "exams"}</span></div>
    <div class="exam-grid">${exams.map((exam) => {
      const completed = exam.attempts.filter((attempt) => attempt.status === "completed");
      const score = completed.length ? Math.round(average(completed.map((attempt) => attempt.score))) : null;
      const drafts = exam.attempts.filter((attempt) => attempt.status === "inProgress").length;
      return `<article class="exam-card" data-action="open-exam" data-exam-id="${escapeHtml(exam.id)}">
        <div class="card-icon">▤</div><h3>${escapeHtml(exam.name)}</h3>
        <div class="card-meta">${exam.questions.length} questions · ${exam.sets.length} sets</div>
        <div class="card-bottom"><span class="score-pill">${score === null ? "Not started" : `Average ${score}%`}</span><span class="card-meta">${drafts ? `${drafts} in progress` : `${completed.length} runs`}</span></div>
      </article>`;
    }).join("")}</div>`;
}

function columnSelect(key, label, required = true) {
  const headers = createState.headers;
  const options = headers.map((header, index) => `<option value="${index}" ${createState.mapping[key] === index ? "selected" : ""}>${escapeHtml(header || `Column ${index + 1}`)}</option>`).join("");
  return `<div class="field"><label for="map-${key}">${label}${required ? " *" : ""}</label><select id="map-${key}" data-map="${key}"><option value="">Choose a column</option>${options}</select></div>`;
}

function renderCreate() {
  if (!createState) createState = { fileName: "", rows: [], headers: [], mapping: {}, optionMode: "single", topics: [] };
  const state = createState;
  const hasData = state.rows.length > 0;
  const topicSection = hasData ? `
    <div class="form-section"><h2>3. Choose your topic balance</h2><p class="field-hint">Set the share of questions for each topic in every exam set. The total must equal 100%.</p>
      ${state.topics.length ? `<table class="topic-table"><thead><tr><th>Topic</th><th>Questions in bank</th><th>Share</th></tr></thead><tbody>${state.topics.map((topic, index) => `<tr><td>${escapeHtml(topic.name)}</td><td>${topic.count}</td><td><input aria-label="Percentage for ${escapeHtml(topic.name)}" type="number" min="0" max="100" step="1" value="${topic.percent}" data-topic-index="${index}"> %</td></tr>`).join("")}</tbody></table><div class="topic-summary ${state.topicTotal !== 100 ? "invalid" : ""}">Distribution total: <strong>${state.topicTotal}%</strong>${state.topicTotal !== 100 ? " — adjust the percentages to equal 100%." : " — balanced and ready."}</div>` : `<div class="preview-box">Map the topic column to see the available topics.</div>`}
    </div>` : "";
  app.innerHTML = `
    <div class="breadcrumb"><button data-action="home">← Dashboard</button> <span> / Create exam</span></div>
    <div class="page-heading"><div><div class="eyebrow">New exam</div><h1>Build your question bank.</h1><p class="subheading">Import questions, map your spreadsheet, and generate balanced sets.</p></div></div>
    <form id="create-form" class="panel form-panel" novalidate>
      <div class="form-section"><h2>1. Exam details & spreadsheet</h2><p class="field-hint">Give your exam a name, then upload an Excel or CSV question file. The first row should contain column headers.</p>
        <div class="field-grid">
          <div class="field"><label for="exam-name">Exam name *</label><input id="exam-name" name="examName" value="${escapeHtml(state.name || "")}" placeholder="e.g. Biology — final review"></div>
          <div class="field"><label for="question-file">Question file *</label><div class="file-drop"><div class="file-icon">▦</div><div class="file-drop-content"><strong>${state.fileName ? "File selected" : "Choose a spreadsheet"}</strong><span>${escapeHtml(state.fileName || "Excel (.xlsx, .xls) or CSV")}</span></div><input id="question-file" type="file" accept=".xlsx,.xls,.csv"></div></div>
        </div>
        ${state.sheetNames?.length > 1 ? `<div class="field" style="margin-top:14px"><label for="sheet-select">Worksheet</label><select id="sheet-select">${state.sheetNames.map((name, i) => `<option value="${i}" ${i === state.sheetIndex ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}</select></div>` : ""}
        <label class="photos-flag"><input type="checkbox" id="has-photos" ${state.hasPhotos ? "checked" : ""}> <span><strong>I have photos to add to some questions</strong><small>After the questions are loaded, you will attach each photo to its question. Photos appear under the question during the exam.</small></span></label>
      </div>
      ${hasData ? `<div class="form-section"><h2>2. Map your columns</h2><p class="field-hint">Tell us where each question field lives. For answers, use comma-separated letters (A, C), option numbers (1, 3), or exact option text.</p>
        <div class="mapping-grid">${columnSelect("topic", "Topic")}${columnSelect("question", "Question")}${columnSelect("correct", "Correct answer")}${columnSelect("explanation", "Explanation", false)}</div>
        <div class="field"><span class="field-label">How are options stored? *</span><div class="mapping-toggle"><button type="button" class="${state.optionMode === "single" ? "active" : ""}" data-option-mode="single">One column</button><button type="button" class="${state.optionMode === "multiple" ? "active" : ""}" data-option-mode="multiple">Separate columns</button></div></div>
        ${state.optionMode === "single" ? `<div class="mapping-grid">${columnSelect("options", "Options list")}<div class="field"><label for="option-delimiter">Separate options with</label><select id="option-delimiter"><option value="auto" ${state.delimiter === "auto" ? "selected" : ""}>New line, |, ;, or , (automatic)</option><option value="newline" ${state.delimiter === "newline" ? "selected" : ""}>New line</option><option value="pipe" ${state.delimiter === "pipe" ? "selected" : ""}>Vertical bar |</option><option value="semicolon" ${state.delimiter === "semicolon" ? "selected" : ""}>Semicolon ;</option><option value="comma" ${state.delimiter === "comma" ? "selected" : ""}>Comma ,</option></select></div></div>` : `<div class="field"><span class="field-label">Select option columns in display order *</span><div class="mapping-grid">${state.headers.map((header, index) => `<label class="field" style="display:flex;align-items:center;gap:8px;font-size:11px"><input type="checkbox" data-option-column="${index}" ${state.optionColumns?.includes(index) ? "checked" : ""} style="width:auto"> ${escapeHtml(header || `Column ${index + 1}`)}</label>`).join("")}</div></div>`}
        <div class="field-grid"><div class="field"><label for="count-mode">Number of correct answers *</label><select id="count-mode"><option value="constant" ${state.countMode !== "column" ? "selected" : ""}>Use a constant for all questions</option><option value="column" ${state.countMode === "column" ? "selected" : ""}>Read from a column</option></select></div>${state.countMode === "column" ? columnSelect("count", "Answer count column") : `<div class="field"><label for="count-constant">Correct answers per question *</label><select id="count-constant">${[1, 2, 3].map((n) => `<option value="${n}" ${Number(state.countConstant || 1) === n ? "selected" : ""}>${n}</option>`).join("")}</select></div>`}</div>
        <div class="preview-box">Found ${state.rows.length} rows in “${escapeHtml(state.sheetNames?.[state.sheetIndex] || "worksheet")}”. Correct answers can be letters, numbers, or text matching the option. Example: <strong>A, C</strong>.</div>
      </div>
      <div class="form-section"><h2>3. Generate exam sets</h2><p class="field-hint">Each set uses the same topic mix. Questions are sampled without duplicates within a set; questions may appear in more than one set.</p>
        <div class="field-grid"><div class="field"><label for="questions-per-set">Questions per set *</label><input id="questions-per-set" type="number" min="1" max="500" value="${escapeHtml(state.questionsPerSet || 20)}"></div><div class="field"><label for="set-count">Number of sets *</label><input id="set-count" type="number" min="1" max="100" value="${escapeHtml(state.setCount || 3)}"></div></div>
        <div class="field"><label for="passing-score">Passing score (%) *</label><input id="passing-score" type="number" min="1" max="100" step="1" value="${escapeHtml(state.passingScore ?? 62)}"><span class="field-hint">Set the minimum score needed to pass. You can change this before creating the exam.</span></div>
      </div>${topicSection}
      <div id="form-error" class="inline-error" role="alert"></div>
      <div class="form-actions"><button type="button" class="button button-quiet" data-action="home">Cancel</button><button type="submit" id="create-submit" class="button button-primary">${state.hasPhotos ? "Continue to photos →" : "Create exam & generate sets →"}</button></div>` : ""}
    </form>`;
  updateTopicSummary();
}

function updateTopicSummary() {
  if (!createState?.topics) return;
  createState.topicTotal = createState.topics.reduce((sum, topic) => sum + Number(topic.percent || 0), 0);
  const summary = document.querySelector(".topic-summary");
  if (summary) {
    summary.classList.toggle("invalid", createState.topicTotal !== 100);
    summary.innerHTML = `Distribution total: <strong>${createState.topicTotal}%</strong>${createState.topicTotal !== 100 ? " — adjust the percentages to equal 100%." : " — balanced and ready."}`;
  }
}

function setTopicList() {
  const topicColumn = Number(createState.mapping.topic);
  const counts = new Map();
  if (!Number.isInteger(topicColumn)) {
    createState.topics = [];
    return;
  }
  for (const row of createState.rows) {
    const topic = String(row[topicColumn] ?? "").trim();
    if (topic) counts.set(topic, (counts.get(topic) || 0) + 1);
  }
  const prior = new Map(createState.topics.map((topic) => [topic.name, topic.percent]));
  const names = [...counts.keys()].sort((a, b) => a.localeCompare(b));
  const defaultPercent = names.length ? Math.floor(100 / names.length) : 0;
  let remainder = 100 - defaultPercent * names.length;
  createState.topics = names.map((name) => ({
    name,
    count: counts.get(name),
    percent: prior.has(name) ? prior.get(name) : defaultPercent + (remainder-- > 0 ? 1 : 0)
  }));
}

function headerName(header, index) {
  return String(header || `Column ${index + 1}`).trim();
}

async function readWorkbook(file) {
  if (!window.XLSX) throw new Error("The spreadsheet reader is unavailable. Check your internet connection and reload the page.");
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array" });
  if (!workbook.SheetNames.length) throw new Error("This file does not contain any worksheets.");
  createState.workbook = workbook;
  createState.sheetNames = workbook.SheetNames;
  createState.sheetIndex = 0;
  loadSheet(0);
}

function loadSheet(sheetIndex) {
  createState.sheetIndex = sheetIndex;
  const sheet = createState.workbook.Sheets[createState.sheetNames[sheetIndex]];
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
  if (!matrix.length || !matrix[0].length) throw new Error("The selected worksheet is empty.");
  createState.headers = matrix[0].map(headerName);
  createState.rows = matrix.slice(1).filter((row) => row.some((value) => String(value).trim()));
  createState.mapping = {};
  const findHeader = (pattern) => createState.headers.findIndex((header) => pattern.test(header.trim().toLowerCase()));
  for (const [key, patterns] of Object.entries({
    topic: [/^topic$/, /^subject$/, /^category$/],
    question: [/^question$/, /^question text$/, /^prompt$/],
    options: [/^options?$/, /^choices?$/, /^answers? options?$/],
    correct: [/^correct answer$/, /^correct answers?$/, /^answer key$/, /^solution$/],
    count: [/^number of correct answers?$/, /^correct answer count$/, /^answer count$/],
    explanation: [/^explanation$/, /^rationale$/, /^feedback$/]
  })) {
    for (const pattern of patterns) {
      const index = findHeader(pattern);
      if (index >= 0) { createState.mapping[key] = index; break; }
    }
  }
  createState.optionMode = "single";
  createState.optionColumns = [];
  createState.countMode = createState.mapping.count === undefined ? "constant" : "column";
  createState.countConstant = 1;
  createState.delimiter = "auto";
  setTopicList();
}

function parseOptions(row) {
  const state = createState;
  if (state.optionMode === "multiple") {
    return (state.optionColumns || []).map((index) => String(row[index] ?? "").trim()).filter(Boolean);
  }
  const value = String(row[state.mapping.options] ?? "").trim();
  if (!value) return [];
  if (state.delimiter === "newline") return value.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
  if (state.delimiter === "pipe") return value.split("|").map((part) => part.trim()).filter(Boolean);
  if (state.delimiter === "semicolon") return value.split(";").map((part) => part.trim()).filter(Boolean);
  if (state.delimiter === "comma") return value.split(",").map((part) => part.trim()).filter(Boolean);
  if (value.includes("\n")) return value.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
  const separator = value.includes("|") ? "|" : value.includes(";") ? ";" : null;
  return separator ? value.split(separator).map((part) => part.trim()).filter(Boolean) :
    value.includes(",") ? value.split(",").map((part) => part.trim()).filter(Boolean) : [value];
}

function parseExpectedCount(row) {
  const raw = createState.countMode === "column" ? row[createState.mapping.count] : createState.countConstant;
  const count = Number(String(raw ?? "").trim());
  if (![1, 2, 3].includes(count)) throw new Error("Each question must have 1, 2, or 3 correct answers.");
  return count;
}

function parseCorrectAnswers(raw, options, expectedCount) {
  const tokens = String(raw ?? "").trim().split(/[,;|\n]/).map((token) => token.trim()).filter(Boolean);
  if (!tokens.length) throw new Error("A correct answer is missing.");
  const indexes = tokens.map((token) => {
    const letter = token.match(/^(?:option\s*)?([a-z])$/i);
    const number = token.match(/^(?:option\s*)?(\d+)$/i);
    let index = -1;
    if (letter) index = letter[1].toUpperCase().charCodeAt(0) - 65;
    else if (number) index = Number(number[1]) - 1;
    else index = options.findIndex((option) => option.toLocaleLowerCase() === token.toLocaleLowerCase());
    if (index < 0 || index >= options.length) throw new Error(`“${token}” does not match an option.`);
    return index;
  });
  if (new Set(indexes).size !== indexes.length) throw new Error("The correct answer contains a duplicate option.");
  if (indexes.length !== expectedCount) throw new Error(`Expected ${expectedCount} correct answer(s), but found ${indexes.length}.`);
  return indexes.sort((a, b) => a - b);
}

function distributeQuestions(questionCount, topics) {
  const exact = topics.map((topic) => questionCount * topic.percent / 100);
  const allocated = exact.map(Math.floor);
  let remaining = questionCount - allocated.reduce((sum, value) => sum + value, 0);
  const order = exact.map((value, index) => ({ index, fraction: value - allocated[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; i < remaining; i++) allocated[order[i].index]++;
  return allocated;
}

function shuffled(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const target = Math.floor(Math.random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function buildQuestions() {
  const state = createState;
  const questions = [];
  for (const [rowIndex, row] of state.rows.entries()) {
    const topic = String(row[state.mapping.topic] ?? "").trim();
    const question = String(row[state.mapping.question] ?? "").trim();
    if (!topic || !question) throw new Error(`Row ${rowIndex + 2} is missing a topic or question.`);
    const options = parseOptions(row);
    if (options.length < 2) throw new Error(`Row ${rowIndex + 2} must have at least two options.`);
    const expectedCount = parseExpectedCount(row);
    const correctIndexes = parseCorrectAnswers(row[state.mapping.correct], options, expectedCount);
    questions.push({
      id: newId(),
      topic,
      question,
      options,
      expectedCount,
      correctIndexes,
      explanation: createState.mapping.explanation === undefined ? "" : String(row[createState.mapping.explanation] ?? "").trim()
    });
  }
  return questions;
}

function makeSets(questions, questionCount, setCount, topics) {
  const quotas = distributeQuestions(questionCount, topics);
  const questionsByTopic = new Map();
  for (const question of questions) {
    if (!questionsByTopic.has(question.topic)) questionsByTopic.set(question.topic, []);
    questionsByTopic.get(question.topic).push(question.id);
  }
  topics.forEach((topic, index) => {
    const available = questionsByTopic.get(topic.name)?.length || 0;
    if (quotas[index] > available) {
      throw new Error(`“${topic.name}” needs ${quotas[index]} question(s) per set, but the file has only ${available}. Increase its share or add more questions.`);
    }
  });
  return Array.from({ length: setCount }, (_, index) => {
    const questionIds = [];
    topics.forEach((topic, topicIndex) => {
      questionIds.push(...shuffled(questionsByTopic.get(topic.name) || []).slice(0, quotas[topicIndex]));
    });
    return { id: newId(), name: `Set ${String(index + 1).padStart(2, "0")}`, questionIds: shuffled(questionIds) };
  });
}

async function createExam(event) {
  event.preventDefault();
  const errorEl = document.querySelector("#form-error");
  errorEl.textContent = "";
  try {
    createState.name = document.querySelector("#exam-name").value.trim();
    createState.questionsPerSet = Number(document.querySelector("#questions-per-set").value);
    createState.setCount = Number(document.querySelector("#set-count").value);
    createState.passingScore = Number(document.querySelector("#passing-score").value);
    if (!createState.name) throw new Error("Enter a name for your exam.");
    if (!Number.isInteger(createState.questionsPerSet) || createState.questionsPerSet < 1 || createState.questionsPerSet > 500) throw new Error("Questions per set must be between 1 and 500.");
    if (!Number.isInteger(createState.setCount) || createState.setCount < 1 || createState.setCount > 100) throw new Error("The number of sets must be between 1 and 100.");
    if (!Number.isInteger(createState.passingScore) || createState.passingScore < 1 || createState.passingScore > 100) throw new Error("The passing score must be a whole percentage between 1 and 100.");
    if (createState.topicTotal !== 100) throw new Error("Topic percentages must add up to exactly 100%.");
    const questions = buildQuestions();
    const topics = createState.topics.map(({ name, percent }) => ({ name, percent }));
    const sets = makeSets(questions, createState.questionsPerSet, createState.setCount, topics);
    const exam = { id: newId(), name: createState.name, createdAt: Date.now(), questions, sets, topics, passingScore: createState.passingScore, attempts: [] };
    createState.hasPhotos = document.querySelector("#has-photos")?.checked ?? createState.hasPhotos;
    if (createState.hasPhotos) {
      createState.pendingExam = exam;
      if (!Array.isArray(createState.photoRows) || !createState.photoRows.length) {
        createState.photoRows = [{ questionIndex: "", dataUrl: "", fileName: "" }];
      }
      setScreen("create-photos");
      return;
    }
    await saveExam(exam);
    createState = null;
    notify("Your exam and sets are ready.");
    setScreen("exam", { examId: exam.id });
  } catch (error) {
    errorEl.textContent = error.message;
  }
}

const MAX_PHOTO_DIMENSION = 1600;
const MAX_PHOTO_BYTES = 500000;
const MAX_PHOTOS_TOTAL_CHARS = 12000000;

function renderCreatePhotos() {
  const exam = createState?.pendingExam;
  if (!exam) return setScreen("create");
  const rows = Array.isArray(createState.photoRows) ? createState.photoRows : (createState.photoRows = []);
  const questionOptions = (selected) => exam.questions.map((question, index) => {
    const text = question.question.length > 90 ? `${question.question.slice(0, 90)}…` : question.question;
    return `<option value="${index}" ${String(selected) === String(index) ? "selected" : ""}>${index + 1}. ${escapeHtml(question.topic)} — ${escapeHtml(text)}</option>`;
  }).join("");
  app.innerHTML = `
    <div class="breadcrumb"><button data-action="home">← Dashboard</button> <span> / Create exam / Photos</span></div>
    <div class="page-heading"><div><div class="eyebrow">New exam</div><h1>Add photos to questions.</h1><p class="subheading">One row per photo: choose the question, then upload the image. It will appear under that question during the exam.</p></div></div>
    <section class="panel form-panel">
      <div class="photo-rows">${rows.length ? rows.map((row, index) => `
        <div class="photo-row">
          <div class="field"><label for="photo-question-${index}">Question</label><select id="photo-question-${index}" data-photo-question="${index}"><option value="">Choose a question</option>${questionOptions(row.questionIndex)}</select></div>
          <div class="field"><label for="photo-file-${index}">Photo</label><input id="photo-file-${index}" type="file" accept="image/*" data-photo-file="${index}">${row.fileName ? `<span class="photo-file-name">${escapeHtml(row.fileName)}</span>` : ""}</div>
          ${row.dataUrl ? `<img class="photo-thumb" src="${row.dataUrl}" alt="Preview of the uploaded photo">` : `<div class="photo-thumb photo-thumb-empty" aria-hidden="true">▦</div>`}
          <button type="button" class="button button-quiet photo-remove" data-action="remove-photo-row" data-photo-index="${index}" aria-label="Remove this photo" title="Remove this photo">🗑</button>
        </div>`).join("") : `<div class="preview-box">No photos added yet. Use the + button to add one, or press Complete to create the exam without photos.</div>`}
      </div>
      <button type="button" class="button button-secondary photo-add" data-action="add-photo-row"><span class="plus">+</span> Add another photo</button>
      <p class="field-hint">You can attach more than one photo to the same question by adding another row for it. Large photos are resized automatically before saving.</p>
      <div id="photo-error" class="inline-error" role="alert"></div>
      <div class="form-actions"><button type="button" class="button button-secondary" data-action="photos-previous">← Previous</button><button type="button" class="button button-primary" data-action="photos-complete">Complete ✓</button></div>
    </section>`;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read this image file."));
    reader.readAsDataURL(file);
  });
}

async function photoFileToDataUrl(file) {
  if (!file.type.startsWith("image/")) throw new Error("Please choose an image file.");
  if (file.type === "image/svg+xml" || file.type === "image/gif") {
    if (file.size > 2000000) throw new Error("This image is too large. Please use a smaller one (under 2 MB).");
    return readFileAsDataUrl(file);
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("Could not read this image file."));
      image.src = objectUrl;
    });
    const largestSide = Math.max(image.naturalWidth, image.naturalHeight);
    if (largestSide <= MAX_PHOTO_DIMENSION && file.size <= MAX_PHOTO_BYTES) {
      return await readFileAsDataUrl(file);
    }
    const scale = Math.min(1, MAX_PHOTO_DIMENSION / largestSide);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function completeCreateWithPhotos() {
  const errorEl = document.querySelector("#photo-error");
  const completeButton = document.querySelector('[data-action="photos-complete"]');
  if (errorEl) errorEl.textContent = "";
  try {
    const exam = createState?.pendingExam;
    if (!exam) return setScreen("create");
    const rows = (createState.photoRows || []).filter((row) => row.dataUrl);
    if (rows.some((row) => row.questionIndex === "" || row.questionIndex === undefined || !exam.questions[Number(row.questionIndex)])) {
      throw new Error("Choose a question for every photo, or remove that row with the trash button.");
    }
    if (rows.reduce((sum, row) => sum + row.dataUrl.length, 0) > MAX_PHOTOS_TOTAL_CHARS) {
      throw new Error("These photos are too large together. Remove some of them or use smaller images.");
    }
    for (const question of exam.questions) delete question.images;
    for (const row of rows) {
      const question = exam.questions[Number(row.questionIndex)];
      if (!Array.isArray(question.images)) question.images = [];
      question.images.push(row.dataUrl);
    }
    if (completeButton) completeButton.disabled = true;
    await saveExam(exam);
    createState = null;
    notify(rows.length ? `Your exam is ready, with ${rows.length} photo${rows.length === 1 ? "" : "s"} attached.` : "Your exam and sets are ready.");
    setScreen("exam", { examId: exam.id });
  } catch (error) {
    if (completeButton) completeButton.disabled = false;
    if (errorEl) errorEl.textContent = error.message;
    else notify(error.message);
  }
}

function questionImagesHtml(question) {
  const images = Array.isArray(question.images)
    ? question.images.filter((src) => typeof src === "string" && src.startsWith("data:image/"))
    : [];
  if (!images.length) return "";
  return `<div class="question-images">${images.map((src, index) => `<img src="${src}" alt="Photo ${index + 1} for this question" loading="lazy">`).join("")}</div>`;
}

async function renderExamDashboard(examId) {
  const exam = (await allExams()).find((item) => item.id === examId);
  if (!exam) return setScreen("home");
  const completed = exam.attempts.filter((attempt) => attempt.status === "completed");
  const scores = completed.map((attempt) => attempt.score);
  const avg = Math.round(average(scores));
  const best = scores.length ? Math.max(...scores) : 0;
  const chartItems = completed.slice().sort((a, b) => a.completedAt - b.completedAt);
  const maxScore = 100;
  const passScore = getPassingScore(exam);
  const setSizes = exam.sets.map((set) => set.questionIds.length);
  const questionsPerSet = setSizes[0] || 0;
  const hasVaryingSetSizes = setSizes.some((size) => size !== questionsPerSet);
  const requiredCorrect = getRequiredCorrect(questionsPerSet, passScore);
  app.innerHTML = `
    <div class="breadcrumb"><button data-action="home">← All exams</button> <span> / ${escapeHtml(exam.name)}</span></div>
    <div class="page-heading"><div><div class="eyebrow">Exam dashboard</div><h1>${escapeHtml(exam.name)}</h1><p class="subheading">${exam.questions.length} questions across ${exam.topics.length} topics · created ${formatDate(exam.createdAt)}</p></div><div class="heading-actions"><button class="button button-secondary" data-action="set-coverage" data-exam-id="${escapeHtml(exam.id)}" data-set-id="all">Question coverage</button></div></div>
    <div class="stats-grid exam-stats-grid">
      <div class="stat-card"><div class="stat-label">Total runs</div><strong>${exam.attempts.length}</strong><small>${completed.length} completed</small></div>
      <div class="stat-card"><div class="stat-label">Average score</div><strong>${completed.length ? `${avg}%` : "—"}</strong><small>Across completed runs</small></div>
      <div class="stat-card"><div class="stat-label">Best result</div><strong>${completed.length ? `${best}%` : "—"}</strong><small>${completed.length ? "Keep it up" : "Your first run awaits"}</small></div>
      <div class="stat-card"><div class="stat-label">Question sets</div><strong>${exam.sets.length}</strong><small>${hasVaryingSetSizes ? "Question count varies by set" : `${questionsPerSet} questions per set`}</small></div>
      <div class="stat-card"><div class="stat-label">Passing score</div><strong>${passScore}%</strong><small>${hasVaryingSetSizes ? "Correct-answer target varies by set" : `Need ${requiredCorrect} of ${questionsPerSet} correct per set`}</small></div>
    </div>
    <div class="dashboard-columns">
      <section class="panel"><div class="panel-heading"><div><h2>Score over time</h2><p>Your completed exam runs, from oldest to newest</p></div>${completed.length ? `<span class="tag">${completed.length} runs</span>` : ""}</div>
        <div class="chart"><div class="chart-plot"><div class="chart-threshold" style="bottom:calc(18px + ${passScore * 1.4}px)" aria-label="Passing score ${passScore}%"><span>Pass ${passScore}%</span></div>${chartItems.length ? chartItems.map((attempt, index) => {
          const set = exam.sets.find((item) => item.id === attempt.setId);
          const exactScore = set?.questionIds.length && Number.isFinite(attempt.correctCount)
            ? attempt.correctCount / set.questionIds.length * 100
            : attempt.score;
          const barClass = exactScore >= passScore ? "chart-bar-passing" : exactScore >= passScore / 2 ? "chart-bar-near-passing" : "chart-bar-below-passing";
          return `<div class="chart-item" title="Run ${index + 1}: ${attempt.score}%"><div class="chart-bar-wrap"><div class="chart-bar ${barClass}" style="height:${Math.max(4, Math.min(100, exactScore / maxScore * 100))}%"><span class="chart-value">${attempt.score}%</span></div></div><span class="chart-label">Run ${index + 1}</span></div>`;
        }).join("") : `<div class="chart-empty">Complete your first set to see your progress here.</div>`}</div></div>
        <div class="chart-legend"><span><i class="legend-line"></i>Passing score</span><span><i class="legend-dot legend-green"></i>At or above pass</span><span><i class="legend-dot legend-yellow"></i>Half pass to pass</span><span><i class="legend-dot legend-red"></i>Below half pass</span></div>
      </section>
      <section class="panel"><div class="panel-heading"><div><h2>Recent activity</h2><p>Open a completed attempt to review its stats</p></div></div><div class="history-list">${exam.attempts.length ? exam.attempts.slice().sort((a, b) => (b.completedAt || b.startedAt) - (a.completedAt || a.startedAt)).slice(0, 5).map((attempt) => `<${attempt.status === "completed" ? "button" : "div"}${attempt.status === "completed" ? ` type="button" data-action="result" data-exam-id="${escapeHtml(exam.id)}" data-attempt-id="${escapeHtml(attempt.id)}" aria-label="View ${escapeHtml(attempt.setName)} results"` : ""} class="history-row"><div><strong>${escapeHtml(attempt.setName)}</strong><br><span>${formatDate(attempt.completedAt || attempt.startedAt)} · ${attempt.status === "completed" ? "Completed" : "In progress"}</span></div><strong>${attempt.status === "completed" ? `${attempt.score}%` : "—"}</strong></${attempt.status === "completed" ? "button" : "div"}>`).join("") : `<div class="chart-empty">No attempts yet. Pick a set to begin.</div>`}</div></section>
    </div>
    <div class="section-label"><h2>Practice sets</h2><span class="muted">Choose a set to start or resume</span></div>
    <div class="set-list">${exam.sets.map((set) => {
      const attempts = exam.attempts.filter((attempt) => attempt.setId === set.id);
      const draft = attempts.find((attempt) => attempt.status === "inProgress");
      const done = attempts.filter((attempt) => attempt.status === "completed");
      return `<article class="set-card" data-action="set-coverage" data-exam-id="${escapeHtml(exam.id)}" data-set-id="${escapeHtml(set.id)}" title="View questions in ${escapeHtml(set.name)}"><div class="set-info"><h3>${escapeHtml(set.name)}</h3><p>${set.questionIds.length} questions · ${done.length} completed run${done.length === 1 ? "" : "s"}</p></div><div class="set-actions"><span class="set-run-meta">${draft ? `Question ${(draft.currentIndex || 0) + 1} in progress` : done.length ? `Best ${Math.max(...done.map((attempt) => attempt.score))}%` : "Ready when you are"}</span><button class="button button-primary" data-action="${draft ? "resume" : "start"}" data-exam-id="${escapeHtml(exam.id)}" data-set-id="${escapeHtml(set.id)}" ${draft ? `data-attempt-id="${escapeHtml(draft.id)}"` : ""}>${draft ? "Resume" : "Start set"} →</button></div></article>`;
    }).join("")}</div>
    ${renderTopicStats("Overall performance by topic", getOverallTopicStats(exam), "Across all completed attempts", passScore)}`;
}

async function renderSetCoverage(examId, setId) {
  const exam = await findExam(examId);
  if (!exam) return setScreen("home");
  const selectedSet = setId && setId !== "all" ? exam.sets.find((set) => set.id === setId) : null;
  if (setId && setId !== "all" && !selectedSet) return setScreen("exam", { examId });
  const memberships = new Map();
  for (const set of exam.sets) {
    for (const questionId of set.questionIds) {
      if (!memberships.has(questionId)) memberships.set(questionId, []);
      memberships.get(questionId).push(set.name);
    }
  }
  const unassigned = exam.questions.filter((question) => !memberships.has(question.id));
  const selectedQuestionIds = selectedSet ? new Set(selectedSet.questionIds) : null;
  const indexedQuestions = exam.questions.map((question, index) => ({ question, index }));
  const visibleQuestions = selectedQuestionIds
    ? indexedQuestions.filter(({ question }) => selectedQuestionIds.has(question.id))
    : indexedQuestions;
  app.innerHTML = `
    <div class="breadcrumb"><button data-action="exam-dashboard" data-exam-id="${escapeHtml(exam.id)}">← ${escapeHtml(exam.name)}</button> <span> / Question coverage</span></div>
    <div class="page-heading"><div><div class="eyebrow">Question coverage</div><h1>Question allocation</h1><p class="subheading">See where each question from the original bank appears.</p></div></div>
    <section class="panel coverage-panel">
      <div class="panel-heading"><div><h2>Questions</h2><p>${visibleQuestions.length} question${visibleQuestions.length === 1 ? "" : "s"} shown</p></div><label class="coverage-filter" for="coverage-filter"><span>Filter questions</span><select id="coverage-filter" data-exam-id="${escapeHtml(exam.id)}"><option value="all" ${selectedSet ? "" : "selected"}>All Questions</option>${exam.sets.map((set) => `<option value="${escapeHtml(set.id)}" ${selectedSet?.id === set.id ? "selected" : ""}>${escapeHtml(set.name)}</option>`).join("")}</select></label></div>
      ${unassigned.length ? `<div class="coverage-action"><div><strong>${unassigned.length} unassigned question${unassigned.length === 1 ? "" : "s"}</strong><p>Create an additional set containing these questions. Existing sets will not change.</p></div><button class="button button-primary" data-action="create-unassigned-set" data-exam-id="${escapeHtml(exam.id)}">Create set from unassigned →</button></div>` : `<div class="coverage-action coverage-complete"><strong>Every question is already included in at least one set.</strong></div>`}
      <div class="table-scroll"><table class="coverage-table"><thead><tr><th>Question no.</th><th>Topic</th><th>Question</th><th>Included in set(s)</th></tr></thead><tbody>${visibleQuestions.map(({ question, index }) => {
        const setNames = memberships.get(question.id) || [];
        return `<tr class="${setNames.length ? "" : "coverage-unassigned"}"><td>${index + 1}</td><td>${escapeHtml(question.topic)}</td><td>${escapeHtml(question.question)}</td><td>${setNames.length ? setNames.map((name) => `<span class="coverage-set-tag">${escapeHtml(name)}</span>`).join(" ") : `<span class="coverage-unassigned-label">Not in any set</span>`}</td></tr>`;
      }).join("")}</tbody></table></div>
    </section>`;
}

async function findExam(examId) {
  return (await allExams()).find((exam) => exam.id === examId);
}

async function createUnassignedSet(examId) {
  const exam = await findExam(examId);
  if (!exam) throw new Error("This exam could not be found.");
  const assignedIds = new Set(exam.sets.flatMap((set) => set.questionIds));
  const questionIds = exam.questions.filter((question) => !assignedIds.has(question.id)).map((question) => question.id);
  if (!questionIds.length) {
    notify("Every question is already included in a set.");
    return;
  }
  const nextNumber = exam.sets.reduce((max, set) => {
    const match = set.name.match(/^Set (\d+)$/);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
  const set = { id: newId(), name: `Set ${String(nextNumber).padStart(2, "0")}`, questionIds };
  exam.sets.push(set);
  await saveExam(exam);
  notify(`Created ${set.name} with ${questionIds.length} previously unassigned question${questionIds.length === 1 ? "" : "s"}.`);
  setScreen("set-coverage", { examId, setId: set.id });
}

async function beginAttempt(examId, setId, attemptId = null) {
  const exam = await findExam(examId);
  if (!exam) throw new Error("This exam could not be found.");
  const set = exam.sets.find((item) => item.id === setId);
  if (!set) throw new Error("This question set could not be found.");
  let attempt = attemptId ? exam.attempts.find((item) => item.id === attemptId) : null;
  if (!attempt) {
    attempt = { id: newId(), setId, setName: set.name, status: "inProgress", startedAt: Date.now(), currentIndex: 0, answers: {}, reviewQuestionIds: [] };
    exam.attempts.push(attempt);
    await saveExam(exam);
  }
  if (!Array.isArray(attempt.reviewQuestionIds)) attempt.reviewQuestionIds = [];
  activeAttempt = { exam, set, attempt };
  setScreen("run");
}

async function persistDraft() {
  const { exam, attempt } = activeAttempt;
  const index = exam.attempts.findIndex((item) => item.id === attempt.id);
  if (index < 0) throw new Error("This attempt is no longer available.");
  exam.attempts[index] = attempt;
  await saveExam(exam);
}

async function renderRun() {
  if (!activeAttempt) return setScreen("home");
  const { exam, set, attempt } = activeAttempt;
  const index = Math.min(attempt.currentIndex || 0, set.questionIds.length - 1);
  const questionId = set.questionIds[index];
  const question = exam.questions.find((item) => item.id === questionId);
  if (!question) throw new Error("A question in this set could not be found.");
  const selected = attempt.answers[question.id] || [];
  const last = index === set.questionIds.length - 1;
  const markedForReview = (attempt.reviewQuestionIds || []).includes(question.id);
  app.innerHTML = `
    <div class="question-shell">
      <div class="exam-topline"><button class="button button-quiet" data-action="exam-dashboard" data-exam-id="${escapeHtml(exam.id)}">← Exit practice</button><span>${escapeHtml(set.name)} · ${set.questionIds.length} questions</span></div>
      <div class="progress-track"><div class="progress-fill" style="width:${(index + 1) / set.questionIds.length * 100}%"></div></div>
      <div class="exam-topline"><span>Question ${index + 1} of ${set.questionIds.length}</span><span class="tag">Saved to your account</span></div>
      <article class="question-card"><span class="question-topic">${escapeHtml(question.topic)}</span><h1>${escapeHtml(question.question)}</h1>
        ${questionImagesHtml(question)}
        <p class="question-instruction">Select ${question.expectedCount === 1 ? "one answer" : `${question.expectedCount} answers`} to continue.</p>
        <div class="option-list">${question.options.map((option, optionIndex) => `<button class="option-button ${selected.includes(optionIndex) ? "selected" : ""}" data-action="toggle-answer" data-option-index="${optionIndex}" aria-pressed="${selected.includes(optionIndex)}"><span class="option-letter">${String.fromCharCode(65 + optionIndex)}</span><span>${escapeHtml(option)}</span></button>`).join("")}</div>
      </article>
      <div class="exam-controls"><button class="button button-secondary" data-action="previous" ${index === 0 ? "disabled" : ""}>← Previous</button><label class="review-checkbox"><input type="checkbox" data-review-question ${markedForReview ? "checked" : ""}> <span>Mark for review</span></label><span class="selection-note">${selected.length} of ${question.expectedCount} selected</span>${activeAttempt.returnToMarked ? `<button class="button button-quiet" data-action="review-marked">Marked questions</button>` : ""}${last ? `<button class="button button-secondary" data-action="marked-review">Review (${(attempt.reviewQuestionIds || []).length})</button><button class="button button-primary" data-action="submit" ${selected.length !== question.expectedCount ? "disabled" : ""}>Submit exam ✓</button>` : `<button class="button button-primary" data-action="next" ${selected.length !== question.expectedCount ? "disabled" : ""}>Next question →</button>`}</div>
    </div>`;
}

function isCorrect(question, selected) {
  if (!selected || selected.length !== question.correctIndexes.length) return false;
  return question.correctIndexes.every((index) => selected.includes(index));
}

async function submitAttempt() {
  const { exam, set, attempt } = activeAttempt;
  const unanswered = set.questionIds.find((questionId) => (attempt.answers[questionId] || []).length !== exam.questions.find((question) => question.id === questionId).expectedCount);
  if (unanswered) return notify("Answer every question before submitting.");
  const correctCount = set.questionIds.filter((questionId) => {
    const question = exam.questions.find((item) => item.id === questionId);
    return isCorrect(question, attempt.answers[questionId]);
  }).length;
  attempt.status = "completed";
  attempt.correctCount = correctCount;
  attempt.score = Math.round((correctCount / set.questionIds.length) * 100);
  attempt.completedAt = Date.now();
  await persistDraft();
  setScreen("result", { examId: exam.id, attemptId: attempt.id });
}

async function renderResult(examId, attemptId) {
  const exam = await findExam(examId);
  const attempt = exam?.attempts.find((item) => item.id === attemptId);
  if (!exam || !attempt || attempt.status !== "completed") return setScreen("home");
  const set = exam.sets.find((item) => item.id === attempt.setId);
  const wrongCount = set.questionIds.length - attempt.correctCount;
  const passScore = getPassingScore(exam);
  const requiredCorrect = getRequiredCorrect(set.questionIds.length, passScore);
  const passed = attempt.correctCount >= requiredCorrect;
  app.innerHTML = `
    <div class="breadcrumb"><button data-action="exam-dashboard" data-exam-id="${escapeHtml(exam.id)}">← ${escapeHtml(exam.name)}</button> <span> / Results</span></div>
    <section class="result-hero"><div><div class="eyebrow">Exam complete · ${escapeHtml(set.name)}</div><h1>${passed ? "You passed!" : "Keep building momentum."}</h1><p>You got ${attempt.correctCount} of ${set.questionIds.length} questions correct. Passing score: ${passScore}% (${requiredCorrect} correct needed).</p></div><div class="result-score"><strong>${attempt.score}%</strong><span>YOUR SCORE</span></div></section>
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-label">Correct answers</div><strong>${attempt.correctCount}<small> / ${set.questionIds.length}</small></strong></div>
      <div class="stat-card"><div class="stat-label">Marked for review</div><strong>${(attempt.reviewQuestionIds || []).length}</strong><small>${wrongCount} incorrect answer${wrongCount === 1 ? "" : "s"} in this run</small></div>
      <div class="stat-card"><div class="stat-label">Completed</div><strong style="font-size:17px">${formatDate(attempt.completedAt)}</strong><small>${new Date(attempt.completedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small></div>
      <div class="stat-card"><div class="stat-label">Exam average</div><strong>${Math.round(average(exam.attempts.filter((item) => item.status === "completed").map((item) => item.score)))}%</strong><small>Across all completed runs</small></div>
    </div>
    ${renderTopicStats("Performance by topic and review status", getAttemptTopicStats(exam, set, attempt), "Review-marked and unmarked questions are scored separately", passScore)}
    <div class="result-actions"><button class="button button-primary" data-action="exam-dashboard" data-exam-id="${escapeHtml(exam.id)}">Back to exam dashboard</button>${wrongCount ? `<button class="button button-secondary" data-action="review" data-exam-id="${escapeHtml(exam.id)}" data-attempt-id="${escapeHtml(attempt.id)}">Review ${wrongCount} incorrect answer${wrongCount === 1 ? "" : "s"} →</button>` : ""}<button class="button button-quiet" data-action="start" data-exam-id="${escapeHtml(exam.id)}" data-set-id="${escapeHtml(attempt.setId)}">Try this set again</button></div>`;
}

function getAttemptTopicStats(exam, set, attempt) {
  const stats = new Map();
  const markedIds = new Set(attempt.reviewQuestionIds || []);
  for (const questionId of set.questionIds) {
    const question = exam.questions.find((item) => item.id === questionId);
    if (!question) continue;
    if (!stats.has(question.topic)) stats.set(question.topic, { topic: question.topic, total: 0, correct: 0, marked: 0, markedCorrect: 0, unmarked: 0, unmarkedCorrect: 0 });
    const topic = stats.get(question.topic);
    const correct = isCorrect(question, attempt.answers[question.id]);
    topic.total++;
    topic.correct += Number(correct);
    if (markedIds.has(question.id)) {
      topic.marked++;
      topic.markedCorrect += Number(correct);
    } else {
      topic.unmarked++;
      topic.unmarkedCorrect += Number(correct);
    }
  }
  return [...stats.values()].sort((a, b) => a.topic.localeCompare(b.topic));
}

function getOverallTopicStats(exam) {
  const stats = new Map();
  for (const attempt of exam.attempts.filter((item) => item.status === "completed")) {
    const set = exam.sets.find((item) => item.id === attempt.setId);
    if (!set) continue;
    for (const row of getAttemptTopicStats(exam, set, attempt)) {
      if (!stats.has(row.topic)) stats.set(row.topic, { topic: row.topic, total: 0, correct: 0, marked: 0, markedCorrect: 0, unmarked: 0, unmarkedCorrect: 0 });
      const total = stats.get(row.topic);
      for (const key of ["total", "correct", "marked", "markedCorrect", "unmarked", "unmarkedCorrect"]) total[key] += row[key];
    }
  }
  return [...stats.values()].sort((a, b) => a.topic.localeCompare(b.topic));
}

function scoreLabel(correct, total) {
  return total ? `${Math.round(correct / total * 100)}% (${correct}/${total})` : "—";
}

function renderTopicScore(correct, total, passScore) {
  if (!total) return "—";
  const score = correct / total * 100;
  const scoreClass = score >= passScore ? "topic-score-passing" : score >= passScore / 2 ? "topic-score-near-passing" : "topic-score-below-passing";
  return `<span class="topic-score ${scoreClass}">${scoreLabel(correct, total)}</span>`;
}

function renderTopicStats(title, stats, description, passScore) {
  const totals = stats.reduce((sum, row) => {
    for (const key of ["total", "correct", "marked", "markedCorrect", "unmarked", "unmarkedCorrect"]) sum[key] += row[key];
    return sum;
  }, { total: 0, correct: 0, marked: 0, markedCorrect: 0, unmarked: 0, unmarkedCorrect: 0 });
  return `<section class="panel topic-stats"><div class="panel-heading"><div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(description)}</p></div></div>${stats.length ? `<div class="table-scroll"><table class="topic-table"><thead><tr><th>Topic</th><th>Score</th><th>Marked for review</th><th>Score on marked</th><th>Not marked for review</th><th>Score on not marked</th></tr></thead><tbody>${stats.map((row) => {
    return `<tr><td>${escapeHtml(row.topic)}</td><td>${renderTopicScore(row.correct, row.total, passScore)}</td><td>${row.marked}</td><td>${renderTopicScore(row.markedCorrect, row.marked, passScore)}</td><td>${row.unmarked}</td><td>${renderTopicScore(row.unmarkedCorrect, row.unmarked, passScore)}</td></tr>`;
  }).join("")}</tbody><tfoot><tr><th>Average</th><td>${renderTopicScore(totals.correct, totals.total, passScore)}</td><td>${totals.marked}</td><td>${renderTopicScore(totals.markedCorrect, totals.marked, passScore)}</td><td>${totals.unmarked}</td><td>${renderTopicScore(totals.unmarkedCorrect, totals.unmarked, passScore)}</td></tr></tfoot></table></div>` : `<div class="chart-empty">Complete an exam set to see topic statistics.</div>`}</section>`;
}

function renderMarkedReview() {
  if (!activeAttempt) return setScreen("home");
  const { exam, set, attempt } = activeAttempt;
  const markedIds = new Set(attempt.reviewQuestionIds || []);
  const marked = set.questionIds.map((id, index) => ({ question: exam.questions.find((item) => item.id === id), index }))
    .filter(({ question }) => question && markedIds.has(question.id));
  app.innerHTML = `
    <div class="breadcrumb"><button data-action="return-to-exam">← Back to exam</button> <span> / Marked questions</span></div>
    <div class="page-heading"><div><div class="eyebrow">${escapeHtml(set.name)} · ${marked.length} marked</div><h1>Questions to review.</h1><p class="subheading">Choose a question to return to it in your exam.</p></div></div>
    ${marked.length ? `<div class="marked-question-list">${marked.map(({ question, index }) => `<button class="marked-question" data-action="jump-to-question" data-question-index="${index}"><span class="question-topic">${escapeHtml(question.topic)}</span><strong>Question ${index + 1}</strong><span>${escapeHtml(question.question)}</span><span class="marked-question-arrow">Review →</span></button>`).join("")}</div>` : `<section class="empty-state"><div class="empty-art">✓</div><h2>No questions marked</h2><p>Return to the exam and use “Mark for review” beside the navigation buttons.</p></section>`}`;
}

async function renderReview(examId, attemptId) {
  const exam = await findExam(examId);
  const attempt = exam?.attempts.find((item) => item.id === attemptId);
  if (!exam || !attempt) return setScreen("home");
  const set = exam.sets.find((item) => item.id === attempt.setId);
  const wrong = set.questionIds.map((id) => exam.questions.find((question) => question.id === id))
    .filter((question) => !isCorrect(question, attempt.answers[question.id]));
  app.innerHTML = `
    <div class="breadcrumb"><button data-action="result" data-exam-id="${escapeHtml(exam.id)}" data-attempt-id="${escapeHtml(attempt.id)}">← Exam summary</button> <span> / Answer review</span></div>
    <div class="page-heading"><div><div class="eyebrow">${escapeHtml(set.name)} · ${wrong.length} to review</div><h1>Learn from each answer.</h1><p class="subheading">Compare your response with the correct answer and the original explanation.</p></div></div>
    ${wrong.length ? wrong.map((question) => {
      const selected = attempt.answers[question.id] || [];
      return `<article class="wrong-question"><span class="question-topic">${escapeHtml(question.topic)}</span><h3>${escapeHtml(question.question)}</h3>
        ${questionImagesHtml(question)}
        <p class="answer-line answer-wrong"><strong>Your answer:</strong> ${selected.length ? selected.map((index) => `${String.fromCharCode(65 + index)}. ${escapeHtml(question.options[index])}`).join("; ") : "No answer"}</p>
        <p class="answer-line answer-right"><strong>Correct answer:</strong> ${question.correctIndexes.map((index) => `${String.fromCharCode(65 + index)}. ${escapeHtml(question.options[index])}`).join("; ")}</p>
        ${question.explanation ? `<div class="explanation"><strong>Explanation</strong><br>${escapeHtml(question.explanation)}</div>` : ""}</article>`;
    }).join("") : `<section class="empty-state"><div class="empty-art">✓</div><h2>Nothing to review</h2><p>You answered every question correctly.</p></section>`}
    <button class="button button-primary" data-action="result" data-exam-id="${escapeHtml(exam.id)}" data-attempt-id="${escapeHtml(attempt.id)}">Back to summary</button>`;
}

function selectMapValue(key, value) {
  if (value === "") delete createState.mapping[key];
  else createState.mapping[key] = Number(value);
  if (key === "topic") setTopicList();
}

app.addEventListener("change", async (event) => {
  const target = event.target;
  try {
    if (target.id === "has-photos") {
      if (createState) createState.hasPhotos = target.checked;
      const submitButton = document.querySelector("#create-submit");
      if (submitButton) submitButton.textContent = target.checked ? "Continue to photos →" : "Create exam & generate sets →";
    } else if (target.matches("[data-photo-question]")) {
      const row = createState?.photoRows?.[Number(target.dataset.photoQuestion)];
      if (row) row.questionIndex = target.value;
    } else if (target.matches("[data-photo-file]")) {
      const row = createState?.photoRows?.[Number(target.dataset.photoFile)];
      const file = target.files?.[0];
      if (row && file) {
        row.dataUrl = await photoFileToDataUrl(file);
        row.fileName = file.name;
        renderCreatePhotos();
      }
    } else if (target.id === "coverage-filter") {
      setScreen("set-coverage", { examId: target.dataset.examId, setId: target.value });
    } else if (target.matches("[data-review-question]") && activeAttempt) {
      const { set, attempt } = activeAttempt;
      const questionId = set.questionIds[attempt.currentIndex];
      const reviewIds = new Set(attempt.reviewQuestionIds || []);
      if (target.checked) reviewIds.add(questionId);
      else reviewIds.delete(questionId);
      attempt.reviewQuestionIds = [...reviewIds];
      await persistDraft();
      renderRun();
    } else if (target.id === "question-file" && target.files?.[0]) {
      createState = { ...(createState || {}), fileName: target.files[0].name, name: document.querySelector("#exam-name")?.value || "" };
      try {
        await readWorkbook(target.files[0]);
        renderCreate();
      } catch (error) {
        createState = null;
        app.innerHTML = `<div class="breadcrumb"><button data-action="home">← Dashboard</button> <span> / Create exam</span></div><section class="empty-state"><div class="empty-art">!</div><h2>Could not read this spreadsheet</h2><p>${escapeHtml(error.message)}</p><button class="button button-secondary" data-action="create">Try another file</button></section>`;
      }
    } else if (target.matches("[data-map]")) {
      selectMapValue(target.dataset.map, target.value);
      renderCreate();
    } else if (target.id === "sheet-select") {
      loadSheet(Number(target.value));
      renderCreate();
    } else if (target.id === "count-mode") {
      createState.countMode = target.value;
      if (target.value === "constant" && !createState.countConstant) createState.countConstant = 1;
      renderCreate();
    } else if (target.id === "count-constant") {
      createState.countConstant = Number(target.value);
    } else if (target.id === "option-delimiter") {
      createState.delimiter = target.value;
    } else if (target.matches("[data-option-column]")) {
      const column = Number(target.dataset.optionColumn);
      const selected = new Set(createState.optionColumns || []);
      if (target.checked) selected.add(column);
      else selected.delete(column);
      createState.optionColumns = [...selected].sort((a, b) => a - b);
    } else if (target.matches("[data-topic-index]")) {
      createState.topics[Number(target.dataset.topicIndex)].percent = Number(target.value);
      updateTopicSummary();
    }
  } catch (error) {
    notify(error.message);
  }
});

app.addEventListener("input", (event) => {
  if (!createState) return;
  if (event.target.id === "exam-name") createState.name = event.target.value;
  if (event.target.id === "questions-per-set") createState.questionsPerSet = event.target.value;
  if (event.target.id === "set-count") createState.setCount = event.target.value;
  if (event.target.id === "passing-score") createState.passingScore = event.target.value;
  if (event.target.matches("[data-topic-index]")) {
    createState.topics[Number(event.target.dataset.topicIndex)].percent = Number(event.target.value);
    updateTopicSummary();
  }
});

app.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-action], [data-option-mode]");
  if (!target) return;
  try {
    if (target.dataset.optionMode) {
      createState.optionMode = target.dataset.optionMode;
      renderCreate();
      return;
    }
    const examId = target.dataset.examId;
    const setId = target.dataset.setId;
    switch (target.dataset.action) {
      case "home": createState = null; activeAttempt = null; setScreen("home"); break;
      case "create": createState = { fileName: "", rows: [], headers: [], mapping: {}, optionMode: "single", topics: [], hasPhotos: false, photoRows: [] }; setScreen("create"); break;
      case "import-local": await importLegacyExams(); break;
      case "add-photo-row":
        if (!Array.isArray(createState.photoRows)) createState.photoRows = [];
        createState.photoRows.push({ questionIndex: "", dataUrl: "", fileName: "" });
        renderCreatePhotos();
        break;
      case "remove-photo-row":
        createState.photoRows.splice(Number(target.dataset.photoIndex), 1);
        renderCreatePhotos();
        break;
      case "photos-previous": setScreen("create"); break;
      case "photos-complete": await completeCreateWithPhotos(); break;
      case "toggle-auth":
        authMode = authMode === "signin" ? "signup" : "signin";
        renderAuth();
        break;
      case "open-exam": setScreen("exam", { examId }); break;
      case "exam-dashboard": activeAttempt = null; setScreen("exam", { examId }); break;
      case "set-coverage": setScreen("set-coverage", { examId, setId }); break;
      case "create-unassigned-set": await createUnassignedSet(examId); break;
      case "start": await beginAttempt(examId, setId); break;
      case "resume": await beginAttempt(examId, setId, target.dataset.attemptId); break;
      case "toggle-answer": {
        const { exam, set, attempt } = activeAttempt;
        const question = exam.questions.find((item) => item.id === set.questionIds[attempt.currentIndex]);
        const optionIndex = Number(target.dataset.optionIndex);
        const selected = new Set(attempt.answers[question.id] || []);
        if (selected.has(optionIndex)) selected.delete(optionIndex);
        else if (selected.size < question.expectedCount) selected.add(optionIndex);
        else return notify(`Select no more than ${question.expectedCount} answer${question.expectedCount === 1 ? "" : "s"}.`);
        attempt.answers[question.id] = [...selected].sort((a, b) => a - b);
        await persistDraft();
        renderRun();
        break;
      }
      case "previous":
        if (activeAttempt.attempt.currentIndex > 0) activeAttempt.attempt.currentIndex--;
        await persistDraft();
        renderRun();
        break;
      case "next": {
        const { exam, set, attempt } = activeAttempt;
        const question = exam.questions.find((item) => item.id === set.questionIds[attempt.currentIndex]);
        if ((attempt.answers[question.id] || []).length !== question.expectedCount) return notify("Select all required answers first.");
        attempt.currentIndex++;
        await persistDraft();
        renderRun();
        break;
      }
      case "submit": await submitAttempt(); break;
      case "review": setScreen("review", { examId, attemptId: target.dataset.attemptId }); break;
      case "result": setScreen("result", { examId, attemptId: target.dataset.attemptId }); break;
      case "marked-review": activeAttempt.returnToMarked = false; setScreen("marked-review"); break;
      case "review-marked": activeAttempt.returnToMarked = false; setScreen("marked-review"); break;
      case "jump-to-question":
        activeAttempt.attempt.currentIndex = Number(target.dataset.questionIndex);
        activeAttempt.returnToMarked = true;
        await persistDraft();
        setScreen("run");
        break;
      case "return-to-exam":
        activeAttempt.returnToMarked = false;
        setScreen("run");
        break;
    }
  } catch (error) {
    console.error(error);
    notify(error.message || "Something went wrong. Please try again.");
  }
});

app.addEventListener("submit", (event) => {
  if (event.target.id === "create-form") createExam(event);
  if (event.target.id === "auth-form") handleAuth(event).catch((error) => {
    console.error(error);
    const message = document.querySelector("#auth-message");
    if (message) message.textContent = error.message || "Authentication failed. Please try again.";
  });
});

accountControls.addEventListener("click", async (event) => {
  if (!event.target.closest('[data-action="sign-out"]')) return;
  try {
    const { error } = await supabaseClient.auth.signOut();
    if (error) throw error;
  } catch (error) {
    console.error(error);
    notify(error.message || "Could not sign out. Please try again.");
  }
});

document.querySelector("#brand-home").addEventListener("click", (event) => {
  event.preventDefault();
  createState = null;
  activeAttempt = null;
  setScreen("home");
});

(async function start() {
  try {
    if (!window.supabase?.createClient || !window.MOCKLY_SUPABASE_CONFIG?.url || !window.MOCKLY_SUPABASE_CONFIG?.publishableKey) {
      throw new Error("Supabase is not configured. Check supabase-config.js and your internet connection.");
    }
    supabaseClient = window.supabase.createClient(
      window.MOCKLY_SUPABASE_CONFIG.url,
      window.MOCKLY_SUPABASE_CONFIG.publishableKey
    );
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw error;
    currentUser = data.session?.user || null;
    renderAccountControls();
    supabaseClient.auth.onAuthStateChange((_event, session) => {
      const previousUserId = currentUser?.id;
      currentUser = session?.user || null;
      renderAccountControls();
      if (previousUserId !== currentUser?.id) {
        activeAttempt = null;
        createState = null;
        screen = { name: "home" };
        setTimeout(() => {
          render().catch((renderError) => {
            console.error(renderError);
            app.innerHTML = `<section class="empty-state"><div class="empty-art">!</div><h2>Couldn't load your exams</h2><p>${escapeHtml(renderError.message || "An unexpected error occurred.")}</p></section>`;
          });
        }, 0);
      }
    });
    if (currentUser) await renderHome();
    else renderAuth();
  } catch (error) {
    console.error(error);
    app.innerHTML = `<section class="empty-state"><div class="empty-art">!</div><h2>Could not connect to Supabase</h2><p>${escapeHtml(error.message || "Check your configuration and internet connection, then reload.")}</p></section>`;
  }
})();
