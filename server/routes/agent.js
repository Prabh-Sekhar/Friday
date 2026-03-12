/**
 * Friday — AI Browser Assistant
 * Agent Route — Runs the agentic loop over WebSocket
 * 
 * Protocol:
 *   Client → Server: { type: "start", command, language }
 *   Client → Server: { type: "tool_result", result }
 *   Server → Client: { type: "status", status, detail }
 *   Server → Client: { type: "tool_call", tool, args }
 *   Server → Client: { type: "complete", message }
 *   Server → Client: { type: "error", error }
 */

const { LLMService } = require('../services/llm-service');

function handleWebSocket(ws) {
  const llm = new LLMService();
  let pendingToolResolve = null;
  const MAX_STEPS = 20;

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    // === Extension sends tool execution result ===
    if (msg.type === 'tool_result' && pendingToolResolve) {
      pendingToolResolve(msg.result);
      pendingToolResolve = null;
      return;
    }

    // === Extension sends a new command ===
    if (msg.type === 'start') {
      runAgentLoop(ws, llm, msg.command, msg.language || 'en');
    }
  });

  ws.on('close', () => {
    console.log('[WS] Client disconnected');
    if (pendingToolResolve) pendingToolResolve({ error: 'Client disconnected' });
  });

  // Helper: send JSON to client
  function send(obj) {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  // Helper: ask extension to execute a tool and wait for the result
  function requestToolExecution(tool, args) {
    return new Promise((resolve) => {
      pendingToolResolve = resolve;
      send({ type: 'tool_call', tool, args });
    });
  }

  // === Main agentic loop ===
  async function runAgentLoop(ws, llm, command, language) {
    try {
      send({ type: 'status', status: 'Thinking...', detail: 'Analyzing your command' });

      let result = await llm.startTask(command, language);

      for (let step = 0; step < MAX_STEPS; step++) {
        if (result.type === 'done') {
          send({ type: 'complete', message: result.message });
          return;
        }

        if (result.type === 'error') {
          send({ type: 'error', error: result.error });
          return;
        }

        if (result.type === 'tool_call') {
          send({ type: 'status', status: humanize(result.tool, result.args), detail: `Step ${step + 1}` });

          // Ask the extension to execute the tool on the active tab
          const toolResult = await requestToolExecution(result.tool, result.args);

          send({ type: 'status', status: 'Thinking...', detail: `Processing step ${step + 1}` });

          // Send observation back to LLM
          result = await llm.submitObservation(toolResult);
        }
      }

      send({ type: 'error', error: `Reached maximum step limit (${MAX_STEPS}).` });
    } catch (err) {
      console.error('[Agent Error]', err);
      send({ type: 'error', error: err.message || 'Execution failed.' });
    }
  }
}

/**
 * Convert raw tool calls into human-readable status messages
 */
function humanize(tool, args) {
  switch (tool) {
    case 'navigate':
      return `Navigating to ${shorten(args.url, 40)}`;
    case 'click':
      return `Clicking element`;
    case 'type':
      return `Typing "${shorten(args.text, 30)}"`;
    case 'press_key':
      return `Pressing ${args.key}`;
    case 'scroll':
      return `Scrolling ${args.direction || 'down'}`;
    case 'read_page':
      return 'Reading page content';
    case 'read_dom':
      return 'Analyzing page elements';
    case 'extract_links':
      return 'Extracting links';
    case 'search_google':
      return `Searching Google for "${shorten(args.query, 30)}"`;
    case 'evaluate_js':
      return 'Running script on page';
    case 'wait':
      return 'Waiting for page';
    case 'go_back':
      return 'Going back';
    case 'screenshot':
      return 'Taking screenshot';
    default:
      return tool.replace(/_/g, ' ');
  }
}

function shorten(s, n) {
  if (!s) return '';
  return s.length > n ? s.substring(0, n) + '…' : s;
}

module.exports = { handleWebSocket };
