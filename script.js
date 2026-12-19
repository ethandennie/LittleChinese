// Local storage keys keep the lesson timer separate from completed study sessions.
const STORAGE_KEYS = {
  sessions: "dailyMandarin.sessions",
  timer: "dailyMandarin.timer",
  auth: "dailyMandarin.auth"
};

const LESSON_DURATION_SECONDS = 10 * 60;
const SAVE_INTERVAL_MS = 3000;
const CLOUD_TIMER_SAVE_INTERVAL_MS = 15000;

const screens = {
  today: document.querySelector("#today-screen"),
  lesson: document.querySelector("#lesson-screen"),
  progress: document.querySelector("#progress-screen")
};

const elements = {
  tabs: document.querySelectorAll(".tab-button"),
  startButton: document.querySelector("#start-lesson-button"),
  completeButton: document.querySelector("#complete-button"),
  completeButtonLabel: document.querySelector("#complete-button-label"),
  completionHint: document.querySelector("#completion-hint"),
  timerDisplay: document.querySelector("#timer-display"),
  timerCaption: document.querySelector("#timer-caption"),
  timerProgress: document.querySelector("#timer-progress"),
  todayStreak: document.querySelector("#today-streak"),
  progressStreak: document.querySelector("#progress-streak"),
  streakMessage: document.querySelector("#streak-message"),
  previewCalendar: document.querySelector("#preview-calendar"),
  progressCalendar: document.querySelector("#progress-calendar"),
  sessionList: document.querySelector("#session-list"),
  sessionCount: document.querySelector("#session-count"),
  emptyHistory: document.querySelector("#empty-history"),
  completionBanner: document.querySelector("#completion-banner"),
  audio: document.querySelector("#vocabulary-audio"),
  audioButton: document.querySelector("#audio-button"),
  audioNote: document.querySelector("#audio-note"),
  authForm: document.querySelector("#auth-form"),
  authEmail: document.querySelector("#auth-email"),
  authPassword: document.querySelector("#auth-password"),
  loginButton: document.querySelector("#login-button"),
  signupButton: document.querySelector("#signup-button"),
  accountSignedIn: document.querySelector("#account-signed-in"),
  signedInEmail: document.querySelector("#signed-in-email"),
  logoutButton: document.querySelector("#logout-button"),
  syncNowButton: document.querySelector("#sync-now-button"),
  syncStatus: document.querySelector("#sync-status"),
  syncIndicator: document.querySelector("#sync-indicator")
};

let sessions = loadSessions();
let timerState = loadTimerState();
let authSession = loadAuthSession();
let activeTab = "today";
let timerInterval = null;
let timerSyncInFlight = false;
let lastCloudTimerSyncAt = 0;
let lastCompletionWasToday = sessions.some((session) =>
  session.isCompleted && session.date === dateKey(new Date())
);

// Use local calendar dates so the study day matches the learner's location.
function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateKey(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function loadSessions() {
  const storedValue = localStorage.getItem(STORAGE_KEYS.sessions);
  if (!storedValue) return [];

  try {
    const parsed = JSON.parse(storedValue);
    if (!Array.isArray(parsed)) throw new TypeError("Session history must be a list.");
    return parsed.filter((session) =>
      session &&
      typeof session.date === "string" &&
      session.isCompleted === true &&
      Number.isFinite(session.totalMinutes)
    );
  } catch (error) {
    console.error("Could not read saved Mandarin sessions:", error);
    return [];
  }
}

function loadTimerState() {
  const storedValue = localStorage.getItem(STORAGE_KEYS.timer);
  if (!storedValue) return { elapsedSeconds: 0, lastUpdated: null, started: false };

  try {
    const parsed = JSON.parse(storedValue);
    const elapsedSeconds = Number(parsed.elapsedSeconds);
    if (!Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
      throw new TypeError("Saved timer duration is invalid.");
    }

    return {
      elapsedSeconds: Math.min(elapsedSeconds, LESSON_DURATION_SECONDS),
      lastUpdated: Number.isFinite(parsed.lastUpdated) ? parsed.lastUpdated : null,
      started: parsed.started === true
    };
  } catch (error) {
    console.error("Could not read the saved Mandarin timer:", error);
    return { elapsedSeconds: 0, lastUpdated: null, started: false };
  }
}

function loadAuthSession() {
  const storedValue = localStorage.getItem(STORAGE_KEYS.auth);
  if (!storedValue) return null;

  try {
    const parsed = JSON.parse(storedValue);
    if (typeof parsed.access_token !== "string" || typeof parsed.refresh_token !== "string") {
      throw new TypeError("Saved sign-in session is invalid.");
    }
    return parsed;
  } catch (error) {
    console.error("Could not read the saved account session:", error);
    localStorage.removeItem(STORAGE_KEYS.auth);
    return null;
  }
}

function isSupabaseConfigured() {
  const config = window.SUPABASE_CONFIG;
  return Boolean(config && config.url?.trim() && config.anonKey?.trim());
}

function supabaseUrl(path) {
  return `${window.SUPABASE_CONFIG.url.trim().replace(/\/+$/, "")}${path}`;
}

function setSyncStatus(message, state = "idle") {
  elements.syncStatus.textContent = message;
  elements.syncIndicator.dataset.state = state;
  elements.syncIndicator.setAttribute("aria-label", `Sync status: ${state}`);
}

function updateAccountUI({ preserveStatus = false } = {}) {
  const configured = isSupabaseConfigured();
  const signedIn = Boolean(authSession?.access_token);
  elements.authForm.hidden = signedIn;
  elements.accountSignedIn.hidden = !signedIn;
  elements.loginButton.disabled = !configured;
  elements.signupButton.disabled = !configured;

  if (preserveStatus) return;
  if (signedIn) {
    elements.signedInEmail.textContent = authSession.user?.email || "Signed in";
    if (!configured) {
      setSyncStatus("Supabase settings are missing. Your saved sign-in cannot sync yet.", "offline");
    }
  } else if (!configured) {
    setSyncStatus("Local mode: add your Supabase settings to turn on account sync.", "offline");
  } else {
    setSyncStatus("Log in or create an account to sync your progress across devices.", "idle");
  }
}

async function responseData(response) {
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!response.ok) {
    const message = data?.msg || data?.message || data?.error_description || data?.error || `Request failed (${response.status}).`;
    throw new Error(message);
  }
  return data;
}

async function authRequest(path, payload) {
  const response = await fetch(supabaseUrl(`/auth/v1/${path}`), {
    method: "POST",
    headers: {
      apikey: window.SUPABASE_CONFIG.anonKey.trim(),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  return responseData(response);
}

function saveAuthSession(session) {
  authSession = session;
  if (session) localStorage.setItem(STORAGE_KEYS.auth, JSON.stringify(session));
  else localStorage.removeItem(STORAGE_KEYS.auth);
  updateAccountUI();
}

async function getValidAuthSession() {
  if (!authSession?.access_token) throw new Error("Please log in to sync your progress.");
  const expiresAt = Number(authSession.expires_at || 0);
  if (expiresAt > Date.now() / 1000 + 60) return authSession;

  const refreshed = await authRequest("token?grant_type=refresh_token", {
    refresh_token: authSession.refresh_token
  });
  if (!refreshed.access_token || !refreshed.refresh_token) {
    saveAuthSession(null);
    throw new Error("Your sign-in expired. Please log in again.");
  }
  const session = {
    ...refreshed,
    expires_at: refreshed.expires_at || Math.floor(Date.now() / 1000) + refreshed.expires_in,
    user: refreshed.user || authSession.user
  };
  saveAuthSession(session);
  return session;
}

async function supabaseRequest(path, options = {}) {
  const session = await getValidAuthSession();
  const response = await fetch(supabaseUrl(`/rest/v1/${path}`), {
    ...options,
    headers: {
      apikey: window.SUPABASE_CONFIG.anonKey.trim(),
      Authorization: `Bearer ${session.access_token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  return responseData(response);
}

function effectiveElapsedSeconds(state) {
  if (!state.started || state.lastUpdated === null) return state.elapsedSeconds;
  const elapsedSinceSave = Math.max(0, (Date.now() - state.lastUpdated) / 1000);
  return Math.min(LESSON_DURATION_SECONDS, state.elapsedSeconds + elapsedSinceSave);
}

async function uploadTimerState() {
  if (!authSession?.access_token || !isSupabaseConfigured()) return;
  const session = await getValidAuthSession();
  const body = {
    user_id: session.user.id,
    elapsed_seconds: Math.floor(timerState.elapsedSeconds),
    started: timerState.started,
    last_updated: timerState.lastUpdated ? new Date(timerState.lastUpdated).toISOString() : null
  };
  await supabaseRequest("lesson_timer?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(body)
  });
  lastCloudTimerSyncAt = Date.now();
}

async function syncProgress() {
  if (!isSupabaseConfigured()) throw new Error("Add the Supabase project URL and public anon key to supabase-config.js first.");
  if (!authSession?.access_token) throw new Error("Please log in before syncing.");
  setSyncStatus("Syncing your progress…", "syncing");

  const remoteSessions = await supabaseRequest(
    "study_sessions?select=date,is_completed,total_minutes&order=date.asc"
  ) || [];
  const byDate = new Map(sessions.map((session) => [session.date, session]));
  for (const session of remoteSessions) {
    if (session.is_completed) {
      byDate.set(session.date, {
        date: session.date,
        isCompleted: true,
        totalMinutes: session.total_minutes
      });
    }
  }
  sessions = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  saveSessions();

  const sessionRows = sessions.map((session) => ({
    user_id: authSession.user.id,
    date: session.date,
    is_completed: session.isCompleted,
    total_minutes: session.totalMinutes
  }));
  if (sessionRows.length) {
    await supabaseRequest("study_sessions?on_conflict=user_id,date", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(sessionRows)
    });
  }

  const remoteTimers = await supabaseRequest(
    `lesson_timer?select=elapsed_seconds,started,last_updated&user_id=eq.${encodeURIComponent(authSession.user.id)}&limit=1`
  ) || [];
  const completedToday = sessions.some((session) =>
    session.isCompleted && session.date === dateKey(new Date())
  );
  const localElapsed = effectiveElapsedSeconds(timerState);
  const remote = remoteTimers[0];
  if (completedToday) {
    timerState = { elapsedSeconds: 0, lastUpdated: null, started: false };
  } else if (remote) {
    const remoteState = {
      elapsedSeconds: Math.min(Number(remote.elapsed_seconds) || 0, LESSON_DURATION_SECONDS),
      lastUpdated: remote.last_updated ? Date.parse(remote.last_updated) : null,
      started: remote.started === true
    };
    const remoteElapsed = effectiveElapsedSeconds(remoteState);
    if (remoteElapsed > localElapsed) {
      timerState = { elapsedSeconds: remoteElapsed, started: true, lastUpdated: Date.now() };
    } else {
      timerState.elapsedSeconds = localElapsed;
      if (timerState.started) timerState.lastUpdated = Date.now();
    }
  } else {
    timerState.elapsedSeconds = localElapsed;
    if (timerState.started) timerState.lastUpdated = Date.now();
  }
  lastCloudTimerSyncAt = Date.now();
  saveTimerState();
  updateTimerDisplay();
  await uploadTimerState();
  renderProgress();
  setSyncStatus("Synced to your account.", "synced");
}

async function handleAuthError(error) {
  console.error("Account or sync request failed:", error);
  setSyncStatus(error.message || "Could not connect to Supabase. Your local progress is still saved.", "error");
}

function saveSessions() {
  try {
    localStorage.setItem(STORAGE_KEYS.sessions, JSON.stringify(sessions));
  } catch (error) {
    console.error("Could not save Mandarin session history:", error);
    alert("Your lesson is complete, but this browser could not save your progress.");
  }
}

function saveTimerState() {
  timerState.lastUpdated = Date.now();
  try {
    localStorage.setItem(STORAGE_KEYS.timer, JSON.stringify(timerState));
  } catch (error) {
    console.error("Could not save Mandarin timer progress:", error);
    elements.timerCaption.textContent = "Timer progress could not be saved in this browser.";
  }
  if (authSession?.access_token && Date.now() - lastCloudTimerSyncAt >= CLOUD_TIMER_SAVE_INTERVAL_MS) {
    syncTimerToCloud();
  }
}

async function syncTimerToCloud() {
  if (timerSyncInFlight || !authSession?.access_token || !isSupabaseConfigured()) return;
  timerSyncInFlight = true;
  try {
    await uploadTimerState();
  } catch (error) {
    await handleAuthError(error);
  } finally {
    timerSyncInFlight = false;
  }
}

function completedDateKeys() {
  return new Set(sessions.filter((session) => session.isCompleted).map((session) => session.date));
}

// A streak starts today if today's lesson is done, otherwise it continues from yesterday.
function calculateStreak() {
  const completed = completedDateKeys();
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);

  if (!completed.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (completed.has(dateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function renderCalendar(container) {
  const completed = completedDateKeys();
  const todayKey = dateKey(new Date());
  container.replaceChildren();

  for (let offset = 13; offset >= 0; offset -= 1) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - offset);
    const key = dateKey(day);
    const item = document.createElement("div");
    item.className = "calendar-day";
    if (completed.has(key)) item.classList.add("is-complete");
    if (key === todayKey) item.classList.add("is-today");
    item.setAttribute("aria-label", `${day.toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${completed.has(key) ? "complete" : "incomplete"}`);

    const square = document.createElement("span");
    square.className = "day-square";
    square.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.textContent = day.toLocaleDateString(undefined, { weekday: "narrow" });
    label.setAttribute("aria-hidden", "true");

    item.append(square, label);
    container.append(item);
  }
}

function renderHistory() {
  const sortedSessions = [...sessions].sort((a, b) => b.date.localeCompare(a.date));
  elements.sessionList.replaceChildren();
  elements.emptyHistory.hidden = sortedSessions.length > 0;
  elements.sessionCount.textContent = `${sortedSessions.length} ${sortedSessions.length === 1 ? "session" : "sessions"}`;

  for (const session of sortedSessions) {
    const item = document.createElement("li");
    item.className = "session-row";
    const date = document.createElement("span");
    date.textContent = parseDateKey(session.date).toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric"
    });
    const duration = document.createElement("span");
    duration.textContent = `${session.totalMinutes} min · complete`;
    item.append(date, duration);
    elements.sessionList.append(item);
  }
}

function renderProgress() {
  const streak = calculateStreak();
  elements.todayStreak.textContent = String(streak);
  elements.progressStreak.textContent = String(streak);
  elements.streakMessage.textContent = streak === 0
    ? "Start a lesson to begin your streak."
    : streak === 1 ? "One day at a time. Keep it going!" : "You're building a lovely habit.";
  renderCalendar(elements.previewCalendar);
  renderCalendar(elements.progressCalendar);
  renderHistory();
}

function switchTab(tabName) {
  if (!screens[tabName]) return;
  activeTab = tabName;

  for (const [name, screen] of Object.entries(screens)) {
    screen.hidden = name !== tabName;
  }
  for (const tab of elements.tabs) {
    const isActive = tab.dataset.tab === tabName;
    tab.classList.toggle("is-active", isActive);
    if (isActive) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }

  if (tabName === "progress") renderProgress();
  document.querySelector(".screen-container").scrollTop = 0;
}

function updateTimerDisplay() {
  const elapsed = Math.min(timerState.elapsedSeconds, LESSON_DURATION_SECONDS);
  const remaining = Math.ceil(Math.max(0, LESSON_DURATION_SECONDS - elapsed));
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  elements.timerDisplay.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  elements.timerProgress.style.width = `${(elapsed / LESSON_DURATION_SECONDS) * 100}%`;

  const isComplete = remaining === 0;
  elements.completeButton.disabled = !isComplete;
  elements.completeButtonLabel.textContent = "Mark Day Complete";
  elements.completionHint.textContent = isComplete
    ? "You completed the full 10-minute lesson. Nice work!"
    : "Complete the full 10 minutes to unlock this button.";
  elements.timerCaption.textContent = isComplete
    ? "Ten minutes complete. You did it!"
    : timerState.started ? "Your lesson timer keeps going while you explore the app." : "Your lesson timer starts when you begin.";
}

function advanceTimer() {
  if (!timerState.started || timerState.elapsedSeconds >= LESSON_DURATION_SECONDS) return;

  const now = Date.now();
  if (timerState.lastUpdated !== null) {
    const elapsedSinceSave = Math.max(0, (now - timerState.lastUpdated) / 1000);
    timerState.elapsedSeconds = Math.min(LESSON_DURATION_SECONDS, timerState.elapsedSeconds + elapsedSinceSave);
  }
  timerState.lastUpdated = now;
  updateTimerDisplay();
  saveTimerState();

  if (timerState.elapsedSeconds >= LESSON_DURATION_SECONDS && timerInterval !== null) {
    window.clearInterval(timerInterval);
    timerInterval = null;
  }
}

function beginLesson() {
  if (!timerState.started) {
    timerState.started = true;
    timerState.lastUpdated = Date.now();
    saveTimerState();
  } else {
    // Include time passed while the page was closed or reloaded.
    advanceTimer();
  }

  if (timerState.elapsedSeconds < LESSON_DURATION_SECONDS && timerInterval === null) {
    timerInterval = window.setInterval(advanceTimer, SAVE_INTERVAL_MS);
  }
  updateTimerDisplay();
  switchTab("lesson");
}

function completeLesson() {
  // The disabled control is the UI guard; this check also protects against direct event calls.
  if (timerState.elapsedSeconds < LESSON_DURATION_SECONDS) return;

  const today = dateKey(new Date());
  const record = { date: today, isCompleted: true, totalMinutes: 10 };
  const existingIndex = sessions.findIndex((session) => session.date === today);
  if (existingIndex >= 0) sessions[existingIndex] = record;
  else sessions.push(record);
  saveSessions();

  timerState = { elapsedSeconds: 0, lastUpdated: null, started: false };
  saveTimerState();
  lastCompletionWasToday = true;
  renderProgress();
  elements.completionBanner.hidden = !lastCompletionWasToday;
  updateTimerDisplay();
  switchTab("progress");
  if (authSession?.access_token) {
    syncProgress().catch(handleAuthError);
  }
}

// Show the completion message only immediately after completing this visit's lesson.
function showProgressTab() {
  elements.completionBanner.hidden = !lastCompletionWasToday;
  switchTab("progress");
}

for (const tab of elements.tabs) {
  tab.addEventListener("click", () => {
    if (tab.dataset.tab === "progress") showProgressTab();
    else switchTab(tab.dataset.tab);
  });
}

elements.startButton.addEventListener("click", beginLesson);
elements.completeButton.addEventListener("click", completeLesson);
elements.audioButton.addEventListener("click", async () => {
  try {
    await elements.audio.play();
    elements.audioNote.textContent = "Playing local pronunciation audio.";
  } catch (error) {
    console.error("Could not play the local vocabulary audio:", error);
    elements.audioNote.textContent = "Audio file not found. Add audio/nihao.mp3 beside these project files.";
  }
});

elements.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!isSupabaseConfigured()) {
    setSyncStatus("Add your Supabase project URL and public anon key to supabase-config.js first.", "offline");
    return;
  }

  elements.loginButton.disabled = true;
  elements.signupButton.disabled = true;
  setSyncStatus("Logging in…", "syncing");
  try {
    const data = await authRequest("token?grant_type=password", {
      email: elements.authEmail.value.trim(),
      password: elements.authPassword.value
    });
    saveAuthSession({
      ...data,
      expires_at: data.expires_at || Math.floor(Date.now() / 1000) + data.expires_in
    });
    await syncProgress();
  } catch (error) {
    await handleAuthError(error);
  } finally {
    updateAccountUI({ preserveStatus: true });
  }
});

elements.signupButton.addEventListener("click", async () => {
  if (!isSupabaseConfigured()) {
    setSyncStatus("Add your Supabase project URL and public anon key to supabase-config.js first.", "offline");
    return;
  }
  if (!elements.authForm.reportValidity()) return;

  elements.loginButton.disabled = true;
  elements.signupButton.disabled = true;
  setSyncStatus("Creating your account…", "syncing");
  try {
    const data = await authRequest("signup", {
      email: elements.authEmail.value.trim(),
      password: elements.authPassword.value
    });
    if (data.access_token && data.refresh_token) {
      saveAuthSession({
        ...data,
        expires_at: data.expires_at || Math.floor(Date.now() / 1000) + data.expires_in
      });
      await syncProgress();
    } else {
      setSyncStatus("Account created. Check your email to confirm it, then log in here.", "idle");
    }
  } catch (error) {
    await handleAuthError(error);
  } finally {
    updateAccountUI({ preserveStatus: true });
  }
});

elements.syncNowButton.addEventListener("click", () => {
  syncProgress().catch(handleAuthError);
});

elements.logoutButton.addEventListener("click", async () => {
  if (!authSession?.access_token) return;
  elements.logoutButton.disabled = true;
  setSyncStatus("Logging out…", "syncing");
  try {
    const session = await getValidAuthSession();
    const response = await fetch(supabaseUrl("/auth/v1/logout"), {
      method: "POST",
      headers: {
        apikey: window.SUPABASE_CONFIG.anonKey.trim(),
        Authorization: `Bearer ${session.access_token}`
      }
    });
    await responseData(response);
    saveAuthSession(null);
    setSyncStatus("Logged out. Your progress remains saved on this device.", "idle");
  } catch (error) {
    await handleAuthError(error);
  } finally {
    elements.logoutButton.disabled = false;
  }
});

// Reconcile timer time on reload, and keep the countdown accurate after returning to the tab.
if (timerState.started && timerState.lastUpdated !== null) {
  advanceTimer();
  if (timerState.elapsedSeconds < LESSON_DURATION_SECONDS) {
    timerInterval = window.setInterval(advanceTimer, SAVE_INTERVAL_MS);
  }
}

updateTimerDisplay();
renderProgress();
elements.completionBanner.hidden = !lastCompletionWasToday;
updateAccountUI();
if (authSession?.access_token && isSupabaseConfigured()) {
  syncProgress().catch(handleAuthError);
}
