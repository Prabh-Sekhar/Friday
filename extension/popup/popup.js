/**
 * Friday — Popup UI Logic
 */

const $ = (id) => document.getElementById(id);
const commandInput = $('commandInput');
const executeBtn = $('executeBtn');
const languageSelect = $('languageSelect');
const activitySection = $('activitySection');
const activityLog = $('activityLog');
const activityDot = $('activityDot');
const activityLabel = $('activityLabel');
const stopBtn = $('stopBtn');
const resultSection = $('resultSection');
const resultText = $('resultText');
const errorSection = $('errorSection');
const errorText = $('errorText');
const settingsBtn = $('settingsBtn');
const settingsPanel = $('settingsPanel');
const closeSettingsBtn = $('closeSettingsBtn');
const serverUrlInput = $('serverUrl');
const maxStepsInput = $('maxSteps');
const saveSettingsBtn = $('saveSettingsBtn');
const historyBtn = $('historyBtn');
const historyPanel = $('historyPanel');
const closeHistoryBtn = $('closeHistoryBtn');
const historyList = $('historyList');

let isExecuting = false;
let stepCount = 0;

// ============ Init ============
document.addEventListener('DOMContentLoaded', async () => {
  await loadSettings();
  setupListeners();
  commandInput.focus();
});

function setupListeners() {
  executeBtn.addEventListener('click', handleRun);
  commandInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); handleRun(); }
  });
  stopBtn.addEventListener('click', handleStop);
  settingsBtn.addEventListener('click', () => toggle(settingsPanel));
  closeSettingsBtn.addEventListener('click', () => toggle(settingsPanel));
  saveSettingsBtn.addEventListener('click', handleSave);
  historyBtn.addEventListener('click', () => { loadHistory(); toggle(historyPanel); });
  closeHistoryBtn.addEventListener('click', () => toggle(historyPanel));
  chrome.runtime.onMessage.addListener(handleMsg);
}

// ============ Run ============
function handleRun() {
  const cmd = commandInput.value.trim();
  if (!cmd || isExecuting) return;

  isExecuting = true;
  executeBtn.disabled = true;
  stepCount = 0;

  // Reset UI
  resultSection.classList.add('hidden');
  errorSection.classList.add('hidden');
  activitySection.classList.remove('hidden');
  activityLog.innerHTML = '';
  activityDot.className = 'dot running';
  activityLabel.textContent = 'Starting...';

  chrome.runtime.sendMessage({
    type: 'EXECUTE_COMMAND',
    payload: { command: cmd, language: languageSelect.value }
  });
}

function handleStop() {
  chrome.runtime.sendMessage({ type: 'STOP_EXECUTION' });
  reset();
  activityLabel.textContent = 'Stopped';
  activityDot.className = 'dot error';
}

// ============ Message Handler ============
function handleMsg(msg) {
  if (!msg?.type) return;

  switch (msg.type) {
    case 'STATUS_UPDATE':
      activityLabel.textContent = msg.payload.status;
      if (msg.payload.status !== 'Thinking...') {
        stepCount++;
        addStep(stepCount, msg.payload.status);
      }
      break;

    case 'TASK_COMPLETE':
      reset();
      activityDot.className = 'dot done';
      activityLabel.textContent = 'Done';
      resultSection.classList.remove('hidden');
      resultText.textContent = msg.payload.message || 'Task completed.';
      saveHistory(commandInput.value.trim(), 'ok', msg.payload.message);
      break;

    case 'TASK_ERROR':
      reset();
      activityDot.className = 'dot error';
      activityLabel.textContent = 'Error';
      errorSection.classList.remove('hidden');
      errorText.textContent = msg.payload.error;
      saveHistory(commandInput.value.trim(), 'fail', msg.payload.error);
      break;
  }
}

// ============ UI Helpers ============
function addStep(num, text) {
  const el = document.createElement('div');
  el.className = 'log-step';
  el.innerHTML = `<div class="log-step-num">${num}</div><div class="log-step-text">${esc(text)}</div>`;
  activityLog.appendChild(el);
  activityLog.scrollTop = activityLog.scrollHeight;
}

function reset() {
  isExecuting = false;
  executeBtn.disabled = false;
}

function toggle(panel) {
  panel.classList.toggle('hidden');
}

function esc(t) {
  const d = document.createElement('div');
  d.textContent = t;
  return d.innerHTML;
}

// ============ Settings ============
async function loadSettings() {
  try {
    const r = await chrome.storage.local.get(['serverUrl', 'maxSteps', 'language']);
    if (r.serverUrl) serverUrlInput.value = r.serverUrl;
    if (r.maxSteps) maxStepsInput.value = r.maxSteps;
    if (r.language) languageSelect.value = r.language;
  } catch {}
}

async function handleSave() {
  await chrome.storage.local.set({
    serverUrl: serverUrlInput.value.trim() || 'http://localhost:3000',
    maxSteps: parseInt(maxStepsInput.value) || 20,
    language: languageSelect.value
  });
  saveSettingsBtn.textContent = '✓ Saved';
  setTimeout(() => { saveSettingsBtn.textContent = 'Save'; }, 1200);
  toggle(settingsPanel);
}

// ============ History ============
async function loadHistory() {
  try {
    const { commandHistory = [] } = await chrome.storage.local.get(['commandHistory']);
    if (!commandHistory.length) {
      historyList.innerHTML = '<div class="history-empty">No commands yet.</div>';
      return;
    }
    historyList.innerHTML = commandHistory.slice().reverse().map(h => `
      <div class="history-item" data-cmd="${esc(h.command)}">
        <div class="history-item-cmd">${esc(h.command)}</div>
        <div class="history-item-meta">
          ${new Date(h.timestamp).toLocaleString()} · <span class="${h.status === 'ok' ? 'ok' : 'fail'}">${h.status === 'ok' ? 'Success' : 'Failed'}</span>
        </div>
      </div>
    `).join('');
    historyList.querySelectorAll('.history-item').forEach(el => {
      el.addEventListener('click', () => { commandInput.value = el.dataset.cmd; toggle(historyPanel); });
    });
  } catch {}
}

async function saveHistory(command, status, result) {
  try {
    const { commandHistory = [] } = await chrome.storage.local.get(['commandHistory']);
    commandHistory.push({ command, status, result: (result || '').substring(0, 200), timestamp: Date.now() });
    if (commandHistory.length > 50) commandHistory.splice(0, commandHistory.length - 50);
    await chrome.storage.local.set({ commandHistory });
  } catch {}
}
