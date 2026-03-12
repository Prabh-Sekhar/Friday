/**
 * Friday — AI Browser Assistant
 * Background Service Worker — WebSocket + chrome.debugger tool execution
 */

// Side Panel setup
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

let ws = null;
let isExecuting = false;
let debuggerAttached = false;
let activeTabId = null;

const RESTRICTED = /^(chrome|chrome-extension|edge|about|devtools):/i;

// ============ Message Listener ============
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'EXECUTE_COMMAND') startExecution(msg.payload);
  if (msg.type === 'STOP_EXECUTION') stopExecution();
  return true;
});

// ============ Start Execution ============
async function startExecution(payload) {
  if (isExecuting) {
    sendToPopup('TASK_ERROR', { error: 'Already running a command.' });
    return;
  }

  const { command, language } = payload;
  isExecuting = true;

  try {
    // Get active tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error('No active tab found.');
    if (RESTRICTED.test(tab.url || '')) throw new Error('Cannot control this page. Navigate to a website first.');

    activeTabId = tab.id;

    // Attach debugger
    await chrome.debugger.attach({ tabId: activeTabId }, '1.3');
    debuggerAttached = true;
    sendToPopup('STATUS_UPDATE', { status: 'Connected to browser' });

    // Connect WebSocket to server
    const settings = await chrome.storage.local.get(['serverUrl']);
    const serverUrl = (settings.serverUrl || 'http://localhost:3000').replace(/^http/, 'ws');

    ws = new WebSocket(`${serverUrl}/ws`);

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'start', command, language: language || 'en' }));
    };

    ws.onmessage = async (event) => {
      const msg = JSON.parse(event.data);

      switch (msg.type) {
        case 'status':
          sendToPopup('STATUS_UPDATE', { status: msg.status, detail: msg.detail });
          break;

        case 'tool_call':
          sendToPopup('STATUS_UPDATE', { status: msg.tool === 'navigate' ? `Going to ${shorten(msg.args?.url)}` : humanizeTool(msg.tool, msg.args) });
          const toolResult = await executeTool(msg.tool, msg.args);
          
          // Auto-read page context after every action so the LLM can see real selectors
          const pageContext = await getPageContext();
          const enrichedResult = { ...toolResult, page: pageContext };
          
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'tool_result', result: enrichedResult }));
          }
          break;

        case 'complete':
          sendToPopup('TASK_COMPLETE', { message: msg.message });
          cleanup();
          break;

        case 'error':
          sendToPopup('TASK_ERROR', { error: msg.error });
          cleanup();
          break;
      }
    };

    ws.onerror = () => {
      sendToPopup('TASK_ERROR', { error: 'Lost connection to Friday server.' });
      cleanup();
    };

    ws.onclose = () => {
      if (isExecuting) {
        sendToPopup('TASK_ERROR', { error: 'Server connection closed.' });
        cleanup();
      }
    };

  } catch (err) {
    sendToPopup('TASK_ERROR', { error: err.message });
    cleanup();
  }
}

// ============ Execute Tool on Active Tab ============
async function executeTool(tool, args) {
  try {
    switch (tool) {
      case 'navigate':
        await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Page.navigate', { url: args.url });
        await sleep(2000);
        return { success: true, message: `Navigated to ${args.url}` };

      case 'click':
        await evalOnPage(`(() => { const el = document.querySelector('${esc(args.selector)}'); if (el) { el.scrollIntoView({block:'center'}); el.click(); return 'clicked'; } return 'not found'; })()`);
        await sleep(500);
        return { success: true, message: `Clicked ${args.selector}` };

      case 'type':
        await evalOnPage(`(() => { const el = document.querySelector('${esc(args.selector)}'); if (el) { el.focus(); el.value = ''; el.value = ${JSON.stringify(args.text)}; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); return 'typed'; } return 'not found'; })()`);
        await sleep(300);
        return { success: true, message: `Typed "${args.text}"` };

      case 'press_key':
        await evalOnPage(`document.dispatchEvent(new KeyboardEvent('keydown', {key:'${esc(args.key)}', code:'${esc(args.key)}', bubbles:true})); document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {key:'${esc(args.key)}', code:'${esc(args.key)}', bubbles:true}));`);
        if (args.key === 'Enter') {
          await evalOnPage(`document.activeElement?.form?.submit?.() || document.activeElement?.dispatchEvent(new KeyboardEvent('keypress', {key:'Enter', code:'Enter', keyCode:13, bubbles:true}));`);
        }
        await sleep(1000);
        return { success: true, message: `Pressed ${args.key}` };

      case 'scroll':
        const amt = args.amount || 500;
        const dir = (args.direction === 'up') ? -amt : amt;
        await evalOnPage(`window.scrollBy(0, ${dir})`);
        return { success: true, message: `Scrolled ${args.direction || 'down'}` };

      case 'read_page':
        const textResult = await evalOnPage(`document.body.innerText.substring(0, 8000)`);
        return { success: true, text: textResult, title: await getTitle(), url: await getUrl() };

      case 'read_dom':
        const domResult = await evalOnPage(`
          (() => {
            const els = document.querySelectorAll('a, button, input, textarea, select, [role="button"], [onclick]');
            const items = [];
            els.forEach((el, i) => {
              if (i > 80) return;
              const tag = el.tagName.toLowerCase();
              const text = (el.textContent || '').trim().substring(0, 60);
              const href = el.href || '';
              let selector = '';
              if (el.id) selector = '#' + el.id;
              else if (el.name) selector = tag + '[name="' + el.name + '"]';
              else if (el.className && typeof el.className === 'string') selector = tag + '.' + el.className.split(' ')[0];
              else selector = tag + ':nth-of-type(' + (Array.from(el.parentNode?.children || []).indexOf(el) + 1) + ')';
              items.push({ tag, text, href: href.substring(0, 100), selector });
            });
            return JSON.stringify(items);
          })()
        `);
        return { success: true, elements: domResult, title: await getTitle(), url: await getUrl() };

      case 'extract_links':
        const links = await evalOnPage(`JSON.stringify(Array.from(document.querySelectorAll('a[href]')).slice(0, 30).map(a => ({text: a.textContent.trim().substring(0, 50), href: a.href})))`);
        return { success: true, links };

      case 'search_google':
        await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Page.navigate', { url: `https://www.google.com/search?q=${encodeURIComponent(args.query)}` });
        await sleep(2000);
        return { success: true, message: `Searched Google for "${args.query}"` };

      case 'evaluate_js':
        const jsResult = await evalOnPage(args.code);
        return { success: true, result: jsResult };

      case 'wait':
        await sleep(args.ms || 1000);
        return { success: true, message: `Waited ${args.ms || 1000}ms` };

      case 'go_back':
        await evalOnPage('window.history.back()');
        await sleep(1000);
        return { success: true, message: 'Went back' };

      case 'screenshot':
        const ss = await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Page.captureScreenshot', { format: 'jpeg', quality: 50 });
        return { success: true, message: 'Screenshot captured', dataLength: ss.data?.length || 0 };

      default:
        return { success: false, error: `Unknown tool: ${tool}` };
    }
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// ============ Helpers ============
async function evalOnPage(expression) {
  try {
    const r = await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
    });
    return r.result?.value ?? null;
  } catch (e) {
    return null;
  }
}

async function getTitle() {
  return await evalOnPage('document.title') || 'Unknown';
}

async function getUrl() {
  return await evalOnPage('window.location.href') || 'Unknown';
}

function esc(s) {
  return (s || '').replace(/'/g, "\\'").replace(/\\/g, '\\\\');
}

function shorten(s, n = 40) {
  if (!s) return '';
  return s.length > n ? s.substring(0, n) + '…' : s;
}

function humanizeTool(tool, args) {
  const map = {
    click: 'Clicking element',
    type: `Typing "${shorten(args?.text, 25)}"`,
    press_key: `Pressing ${args?.key}`,
    scroll: `Scrolling ${args?.direction || 'down'}`,
    read_page: 'Reading page',
    read_dom: 'Analyzing elements',
    extract_links: 'Getting links',
    search_google: `Searching "${shorten(args?.query, 25)}"`,
    wait: 'Waiting...',
    go_back: 'Going back',
    screenshot: 'Capturing screenshot',
  };
  return map[tool] || tool;
}

function stopExecution() {
  cleanup();
  sendToPopup('TASK_ERROR', { error: 'Stopped by user.' });
}

function cleanup() {
  if (ws) { try { ws.close(); } catch {} ws = null; }
  if (debuggerAttached && activeTabId) {
    chrome.debugger.detach({ tabId: activeTabId }).catch(() => {});
    debuggerAttached = false;
  }
  isExecuting = false;
  activeTabId = null;
}

function sendToPopup(type, payload) {
  chrome.runtime.sendMessage({ type, payload }).catch(() => {});
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * Read the current page context: URL, title, and interactive elements with selectors
 */
async function getPageContext() {
  try {
    const url = await evalOnPage('window.location.href') || 'unknown';
    const title = await evalOnPage('document.title') || 'unknown';
    
    const elementsRaw = await evalOnPage(`
      (() => {
        const items = [];
        const seen = new Set();
        const els = document.querySelectorAll('input, textarea, select, button, a[href], [role="button"], [role="link"], [role="search"], [role="searchbox"]');
        for (let i = 0; i < els.length && items.length < 50; i++) {
          const el = els[i];
          if (!el.offsetParent && el.tagName !== 'INPUT') continue; // skip hidden
          const tag = el.tagName.toLowerCase();
          const type = el.type || '';
          const text = (el.textContent || el.ariaLabel || el.placeholder || el.title || '').trim().substring(0, 50);
          if (!text && tag === 'a') continue;
          
          // Build a reliable selector
          let sel = '';
          if (el.id) sel = '#' + el.id;
          else if (el.name) sel = tag + '[name="' + el.name + '"]';
          else if (el.ariaLabel) sel = tag + '[aria-label="' + el.ariaLabel.replace(/"/g, '') + '"]';
          else if (el.placeholder) sel = tag + '[placeholder="' + el.placeholder.replace(/"/g, '').substring(0, 30) + '"]';
          else if (el.className && typeof el.className === 'string' && el.className.trim()) {
            const cls = el.className.trim().split(/\\s+/)[0];
            if (cls && !cls.includes('{')) sel = tag + '.' + cls;
          }
          if (!sel || seen.has(sel)) continue;
          seen.add(sel);
          items.push({ tag, type, text, selector: sel });
        }
        return JSON.stringify(items);
      })()
    `);
    
    return { url, title, elements: elementsRaw || '[]' };
  } catch (e) {
    return { url: 'unknown', title: 'unknown', elements: '[]' };
  }
}
