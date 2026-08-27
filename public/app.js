const screens = {
  auth: document.querySelector("#authScreen"),
  ready: document.querySelector("#readyScreen"),
  practice: document.querySelector("#practiceScreen"),
  timeUp: document.querySelector("#timeUpScreen"),
  feedback: document.querySelector("#feedbackScreen")
};

const state = {
  mode: "signin",
  user: null,
  practice: null,
  selectedAttempt: null,
  selectedReviewTask: "email",
  currentTask: "email",
  responses: { email: "", discussion: "" },
  timing: {
    emailStartedAt: null,
    discussionStartedAt: null,
    emailExtraTime: false,
    discussionExtraTime: false
  },
  timerId: null,
  secondsLeft: 600
};

const elements = {
  screenTitle: document.querySelector("#screenTitle"),
  userLabel: document.querySelector("#userLabel"),
  signOutButton: document.querySelector("#signOutButton"),
  signinTab: document.querySelector("#signinTab"),
  signupTab: document.querySelector("#signupTab"),
  authForm: document.querySelector("#authForm"),
  authSubmit: document.querySelector("#authSubmit"),
  nameField: document.querySelector("#nameField"),
  nameInput: document.querySelector("#nameInput"),
  emailInput: document.querySelector("#emailInput"),
  passwordInput: document.querySelector("#passwordInput"),
  authError: document.querySelector("#authError"),
  startButton: document.querySelector("#startButton"),
  refreshHistoryButton: document.querySelector("#refreshHistoryButton"),
  historyList: document.querySelector("#historyList"),
  taskStep: document.querySelector("#taskStep"),
  taskTitle: document.querySelector("#taskTitle"),
  timer: document.querySelector("#timer"),
  promptCard: document.querySelector("#promptCard"),
  responseInput: document.querySelector("#responseInput"),
  wordCount: document.querySelector("#wordCount"),
  submitTaskButton: document.querySelector("#submitTaskButton"),
  continueButton: document.querySelector("#continueButton"),
  finishNowButton: document.querySelector("#finishNowButton"),
  feedbackOutput: document.querySelector("#feedbackOutput"),
  newPracticeButton: document.querySelector("#newPracticeButton")
};

function showScreen(name) {
  Object.values(screens).forEach((screen) => screen.classList.add("hidden"));
  screens[name].classList.remove("hidden");
}

function setBusy(button, isBusy, text) {
  button.disabled = isBusy;
  if (text) button.textContent = isBusy ? "Please wait..." : text;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}

function setAuthMode(mode) {
  state.mode = mode;
  const isSignup = mode === "signup";
  elements.signinTab.classList.toggle("active", !isSignup);
  elements.signupTab.classList.toggle("active", isSignup);
  elements.nameField.classList.toggle("hidden", !isSignup);
  elements.authSubmit.textContent = isSignup ? "Create account" : "Sign in";
  elements.passwordInput.autocomplete = isSignup ? "new-password" : "current-password";
  elements.authError.textContent = "";
}

function updateShellForUser() {
  const signedIn = Boolean(state.user);
  elements.signOutButton.classList.toggle("hidden", !signedIn);
  elements.userLabel.textContent = signedIn ? `Signed in as ${state.user.name}` : "Student workspace";
  elements.screenTitle.textContent = signedIn ? "Ready room" : "Sign in or create an account";
}

function wordCount(text) {
  return (text.trim().match(/\b[\w'-]+\b/g) || []).length;
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return entities[character];
  });
}

function normalizeText(value = "") {
  return String(value).replace(/\s+/g, " ").trim();
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function renderEmailPrompt(prompt) {
  elements.promptCard.innerHTML = `
    <p class="eyebrow">Write an Email</p>
    <h3>${escapeHtml(prompt.title)}</h3>
    <p>${escapeHtml(prompt.scenario)}</p>
    <p><strong>Recipient:</strong> ${escapeHtml(prompt.recipient)}</p>
    <div>
      <p><strong>Your email should include:</strong></p>
      <ul>${prompt.requiredPoints.map((point) => `<li>${escapeHtml(point)}</li>`).join("")}</ul>
    </div>
  `;
}

function renderDiscussionPrompt(prompt) {
  elements.promptCard.innerHTML = `
    <p class="eyebrow">${escapeHtml(prompt.course)}</p>
    <h3>Write for an Academic Discussion</h3>
    <p><strong>Professor:</strong> ${escapeHtml(prompt.professor)}</p>
    <div class="student-posts">
      ${prompt.students
        .map(
          (student) => `
            <div class="student-post">
              <strong>${escapeHtml(student.name)}</strong>
              <span>${escapeHtml(student.response)}</span>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function startTimer(seconds) {
  clearInterval(state.timerId);
  state.secondsLeft = seconds;
  elements.timer.textContent = formatTime(state.secondsLeft);
  elements.timer.classList.remove("warning");
  state.timerId = setInterval(() => {
    state.secondsLeft -= 1;
    elements.timer.textContent = formatTime(Math.max(0, state.secondsLeft));
    elements.timer.classList.toggle("warning", state.secondsLeft <= 60);
    if (state.secondsLeft <= 0) {
      clearInterval(state.timerId);
      state.responses[state.currentTask] = elements.responseInput.value;
      showScreen("timeUp");
    }
  }, 1000);
}

function loadTask(taskName, continueWithoutTimer = false) {
  state.currentTask = taskName;
  const isEmail = taskName === "email";
  elements.taskStep.textContent = isEmail ? "Task 1 of 2" : "Task 2 of 2";
  elements.taskTitle.textContent = isEmail ? "Write an Email" : "Write for an Academic Discussion";
  elements.submitTaskButton.textContent = isEmail ? "Submit and continue" : "Submit both tasks";
  elements.responseInput.value = state.responses[taskName] || "";
  elements.wordCount.textContent = `${wordCount(elements.responseInput.value)} words`;
  if (isEmail) renderEmailPrompt(state.practice.emailPrompt);
  else renderDiscussionPrompt(state.practice.discussionPrompt);
  showScreen("practice");
  elements.responseInput.focus();
  if (continueWithoutTimer) {
    elements.timer.textContent = "Extra";
    elements.timer.classList.add("warning");
  } else {
    startTimer(isEmail ? state.practice.timers.emailSeconds : state.practice.timers.discussionSeconds);
  }
}

async function loadHistory() {
  const { attempts } = await api("/api/attempts");
  if (!attempts.length) {
    elements.historyList.innerHTML = '<p class="muted">No saved practice yet.</p>';
    return;
  }
  elements.historyList.innerHTML = attempts
    .map(
      (attempt) => `
        <article class="history-card clickable" data-attempt-id="${escapeHtml(attempt.id)}" tabindex="0" role="button">
          <div class="section-head">
            <h3>${escapeHtml(new Date(attempt.createdAt).toLocaleString())}</h3>
            <span class="score-pill">Overall ${escapeHtml(attempt.feedback?.overallScore ?? "N/A")}/6</span>
          </div>
          <p><strong>Email:</strong> ${escapeHtml(attempt.emailPrompt.title)}</p>
          <p><strong>Discussion:</strong> ${escapeHtml(attempt.discussionPrompt.topic)}</p>
          <p>${escapeHtml((attempt.feedback?.priorityMistakes || []).slice(0, 2).join(" "))}</p>
        </article>
      `
    )
    .join("");
}

function renderAnnotatedText(text, annotations = []) {
  const source = String(text || "");
  const segments = [];
  const usedRanges = [];

  annotations.forEach((annotation) => {
    const quote = String(annotation.exactQuote || "").trim();
    if (!quote) return;
    const searchStart = usedRanges.length ? Math.max(...usedRanges.map((range) => range.end)) : 0;
    let index = source.indexOf(quote, searchStart);
    if (index === -1) index = source.indexOf(quote);
    if (index === -1) {
      const normalizedQuote = normalizeText(quote);
      const normalizedSource = normalizeText(source);
      const normalizedIndex = normalizedSource.indexOf(normalizedQuote);
      if (normalizedIndex !== -1) return;
      return;
    }
    const end = index + quote.length;
    const overlaps = usedRanges.some((range) => index < range.end && end > range.start);
    if (!overlaps) usedRanges.push({ start: index, end, annotation });
  });

  usedRanges.sort((a, b) => a.start - b.start);
  let cursor = 0;
  usedRanges.forEach((range) => {
    if (range.start > cursor) segments.push(escapeHtml(source.slice(cursor, range.start)));
    segments.push(`
      <span class="annotation" tabindex="0">
        ${escapeHtml(source.slice(range.start, range.end))}
        <span class="annotation-popover">
          <strong>${escapeHtml(range.annotation.category)}</strong>
          <em>${escapeHtml(range.annotation.suggestion)}</em>
          <span>${escapeHtml(range.annotation.explanation)}</span>
        </span>
      </span>
    `);
    cursor = range.end;
  });
  if (cursor < source.length) segments.push(escapeHtml(source.slice(cursor)));
  return segments.join("");
}

function renderTaskReview(attempt, taskName) {
  const isEmail = taskName === "email";
  const taskFeedback = isEmail ? attempt.feedback.email : attempt.feedback.discussion;
  const response = isEmail ? attempt.emailResponse : attempt.discussionResponse;
  const prompt = isEmail ? attempt.emailPrompt : attempt.discussionPrompt;
  const title = isEmail ? "Email task" : "Academic discussion task";

  return `
    <article class="feedback-card full">
      <div class="section-head">
        <div>
          <p class="eyebrow">${escapeHtml(title)}</p>
          <h3>${escapeHtml(isEmail ? prompt.title : prompt.topic)}</h3>
        </div>
        <span class="score-pill">${escapeHtml(taskFeedback.score)}/6</span>
      </div>
      <p>${escapeHtml(taskFeedback.summary || "Review the highlighted parts for specific improvement suggestions.")}</p>
    </article>
    <article class="review-layout">
      <section class="marked-response">
        <h3>Your writing</h3>
        <p>${renderAnnotatedText(response, taskFeedback.annotations || [])}</p>
      </section>
      <aside class="feedback-card">
        <h3>Teacher notes</h3>
        <p><strong>Strengths</strong></p>
        <ul>${taskFeedback.strengths.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
        <p><strong>Improve next</strong></p>
        <ul>${taskFeedback.improvements.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
        <p><strong>Useful language</strong></p>
        <ul>${taskFeedback.usefulLanguage.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
      </aside>
    </article>
  `;
}

function renderFeedback(attempt, taskName = state.selectedReviewTask || "email") {
  const feedback = attempt.feedback;
  state.selectedAttempt = attempt;
  state.selectedReviewTask = taskName;
  const taskCard = (title, data) => `
    <button class="task-review-card ${title.toLowerCase().includes(taskName) ? "active" : ""}" data-review-task="${title.toLowerCase().includes("email") ? "email" : "discussion"}" type="button">
      <div class="section-head">
        <h3>${title}</h3>
        <span class="score-pill">${escapeHtml(data.score)}/6</span>
      </div>
      <p>${escapeHtml(data.summary || data.improvements[0] || "Open detailed review.")}</p>
    </button>
  `;

  elements.feedbackOutput.innerHTML = `
    <article class="feedback-card full">
      <div class="section-head">
        <h3>Approximate overall score</h3>
        <span class="score-pill">${escapeHtml(feedback.overallScore)}/6</span>
      </div>
      <p>This is practice feedback, not an official TOEFL score. Source: ${escapeHtml(feedback.source)}.</p>
      <ul>${feedback.priorityMistakes.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </article>
    <div class="task-review-tabs">
      ${taskCard("Email task", feedback.email)}
      ${taskCard("Academic discussion task", feedback.discussion)}
    </div>
    ${renderTaskReview(attempt, taskName)}
  `;
}

async function openAttempt(attemptId) {
  elements.feedbackOutput.innerHTML = '<article class="feedback-card full"><h3>Loading saved feedback...</h3><p>Please wait.</p></article>';
  showScreen("feedback");
  const { attempt } = await api(`/api/attempts/${encodeURIComponent(attemptId)}`);
  renderFeedback(attempt, "email");
}

async function submitCurrentTask() {
  clearInterval(state.timerId);
  state.responses[state.currentTask] = elements.responseInput.value.trim();
  if (!state.responses[state.currentTask]) {
    elements.responseInput.focus();
    return;
  }

  if (state.currentTask === "email") {
    state.timing.emailFinishedAt = new Date().toISOString();
    state.timing.emailSecondsRemaining = Math.max(0, state.secondsLeft);
    state.timing.discussionStartedAt = new Date().toISOString();
    loadTask("discussion");
    return;
  }

  state.timing.discussionFinishedAt = new Date().toISOString();
  state.timing.discussionSecondsRemaining = Math.max(0, state.secondsLeft);
  setBusy(elements.submitTaskButton, true, "Submit both tasks");
  elements.feedbackOutput.innerHTML = '<article class="feedback-card full"><h3>Analyzing your writing...</h3><p>Please wait while feedback is prepared.</p></article>';
  showScreen("feedback");

  const { attempt } = await api("/api/attempts", {
    method: "POST",
    body: JSON.stringify({
      attemptId: state.practice.attemptId,
      emailPrompt: state.practice.emailPrompt,
      discussionPrompt: state.practice.discussionPrompt,
      emailResponse: state.responses.email,
      discussionResponse: state.responses.discussion,
      timing: state.timing
    })
  });
  renderFeedback(attempt, "email");
  setBusy(elements.submitTaskButton, false, "Submit both tasks");
  await loadHistory();
}

function showFeedbackError(error) {
  elements.feedbackOutput.innerHTML = `
    <article class="feedback-card full">
      <h3>Feedback error</h3>
      <p>${escapeHtml(error.message)}</p>
      <p>Your account is still saved. If this is a credits issue, add credits in OpenAI Platform billing and submit again.</p>
    </article>
  `;
}

elements.signinTab.addEventListener("click", () => setAuthMode("signin"));
elements.signupTab.addEventListener("click", () => setAuthMode("signup"));

elements.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  elements.authError.textContent = "";
  setBusy(elements.authSubmit, true, state.mode === "signup" ? "Create account" : "Sign in");
  try {
    const payload = {
      name: elements.nameInput.value,
      email: elements.emailInput.value,
      password: elements.passwordInput.value
    };
    const { user } = await api(`/api/${state.mode}`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    state.user = user;
    updateShellForUser();
    showScreen("ready");
    await loadHistory();
  } catch (error) {
    elements.authError.textContent = error.message;
  } finally {
    setBusy(elements.authSubmit, false, state.mode === "signup" ? "Create account" : "Sign in");
  }
});

elements.signOutButton.addEventListener("click", async () => {
  await api("/api/signout", { method: "POST" });
  state.user = null;
  updateShellForUser();
  showScreen("auth");
});

elements.startButton.addEventListener("click", async () => {
  setBusy(elements.startButton, true, "Yes, start");
  state.practice = await api("/api/practice/start", { method: "POST" });
  state.responses = { email: "", discussion: "" };
  state.timing = {
    emailStartedAt: new Date().toISOString(),
    discussionStartedAt: null,
    emailExtraTime: false,
    discussionExtraTime: false
  };
  setBusy(elements.startButton, false, "Yes, start");
  loadTask("email");
});

elements.responseInput.addEventListener("input", () => {
  elements.wordCount.textContent = `${wordCount(elements.responseInput.value)} words`;
});

elements.submitTaskButton.addEventListener("click", () => {
  submitCurrentTask().catch((error) => {
    showFeedbackError(error);
  });
});

elements.continueButton.addEventListener("click", () => {
  state.timing[`${state.currentTask}ExtraTime`] = true;
  loadTask(state.currentTask, true);
});

elements.finishNowButton.addEventListener("click", () => {
  submitCurrentTask().catch((error) => {
    showFeedbackError(error);
  });
});

elements.newPracticeButton.addEventListener("click", () => {
  elements.screenTitle.textContent = "Ready room";
  showScreen("ready");
});

elements.refreshHistoryButton.addEventListener("click", () => {
  loadHistory().catch(() => {
    elements.historyList.innerHTML = '<p class="error">Could not load history.</p>';
  });
});

elements.historyList.addEventListener("click", (event) => {
  const card = event.target.closest("[data-attempt-id]");
  if (!card) return;
  openAttempt(card.dataset.attemptId).catch((error) => {
    elements.historyList.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  });
});

elements.historyList.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  const card = event.target.closest("[data-attempt-id]");
  if (!card) return;
  event.preventDefault();
  openAttempt(card.dataset.attemptId).catch((error) => {
    elements.historyList.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  });
});

elements.feedbackOutput.addEventListener("click", (event) => {
  const button = event.target.closest("[data-review-task]");
  if (!button || !state.selectedAttempt) return;
  renderFeedback(state.selectedAttempt, button.dataset.reviewTask);
});

async function boot() {
  setAuthMode("signin");
  const { user } = await api("/api/me");
  state.user = user;
  updateShellForUser();
  if (user) {
    showScreen("ready");
    await loadHistory();
  } else {
    showScreen("auth");
  }
}

boot().catch(() => showScreen("auth"));
