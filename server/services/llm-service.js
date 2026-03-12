/**
 * Friday — AI Browser Assistant
 * LLM Service — Local Ollama or remote OpenRouter
 */

const OpenAI = require('openai');
const { buildSystemPrompt } = require('./prompt-builder');

class LLMService {
  constructor() {
    const baseURL = process.env.LLM_BASE_URL || 'http://localhost:11434/v1';
    const apiKey = process.env.LLM_API_KEY || process.env.OPENROUTER_API_KEY || 'ollama';

    this.openai = new OpenAI({ baseURL, apiKey });
    this.model = process.env.LLM_MODEL || 'qwen3.5:2b';
    this.maxRetries = 3;
    this.conversationHistory = [];
    this.originalTask = '';
  }

  async startTask(userCommand, language) {
    this.originalTask = userCommand;
    const systemPrompt = buildSystemPrompt(language);

    this.conversationHistory = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `/no_think\nTASK: ${userCommand}\n\nRespond with your FIRST action as a JSON block.` }
    ];

    return this._infer();
  }

  async submitObservation(toolResult) {
    // Format page context clearly so the model uses real selectors
    let pageInfo = '';
    if (toolResult.page) {
      pageInfo = `\nCURRENT PAGE: ${toolResult.page.url}\nTITLE: ${toolResult.page.title}\n`;
      try {
        const elements = JSON.parse(toolResult.page.elements || '[]');
        if (elements.length > 0) {
          pageInfo += 'INTERACTIVE ELEMENTS ON PAGE (use these exact selectors):\n';
          for (const el of elements.slice(0, 30)) {
            pageInfo += `- ${el.tag}${el.type ? '(' + el.type + ')' : ''}: "${el.text}" → selector: ${el.selector}\n`;
          }
        }
      } catch {}
    }

    let actionResult = toolResult.message || toolResult.error || 'Action completed.';

    this.conversationHistory.push({
      role: 'user',
      content: `/no_think\nTASK: ${this.originalTask}\n\nLAST ACTION RESULT: ${actionResult}\n${pageInfo}\nIMPORTANT: Use ONLY the selectors listed above. What is the NEXT action? Respond with JSON only.`
    });

    return this._infer();
  }

  async _infer() {
    let lastError;
    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      try {
        const res = await this.openai.chat.completions.create({
          model: this.model,
          messages: this.conversationHistory,
          temperature: 0.2,
          max_tokens: 1024,
        });
        let text = res.choices[0].message.content || '';
        // Strip Qwen thinking blocks if present
        text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        text = text.replace(/^Thinking\.\.\.[\s\S]*?\.\.\.done thinking\.?\s*/i, '').trim();
        this.conversationHistory.push({ role: 'assistant', content: text });
        console.log('[LLM]', text.substring(0, 200));
        return this._parse(text);
      } catch (err) {
        lastError = err;
        const s = err.status;
        if (s === 429) { await this._sleep((attempt + 1) * 3000); continue; }
        if (s === 502 || s === 500) { await this._sleep(2000); continue; }
        break;
      }
    }
    throw lastError;
  }

  _parse(text) {
    if (!text?.trim()) return { type: 'error', error: 'Empty response' };

    let parsed = null, block = '';

    // Try parsing entire text as JSON first
    try { parsed = JSON.parse(text.trim()); block = text; } catch {}

    // JSON in code block
    if (!parsed) {
      const m1 = text.match(/```(?:json)?\s*\n?\s*(\{[\s\S]*\})\s*\n?\s*```/);
      if (m1) try { parsed = JSON.parse(m1[1]); block = m1[0]; } catch {}
    }

    // Extract JSON by matching balanced braces
    if (!parsed) {
      const jsonStr = this._extractJSON(text);
      if (jsonStr) try { parsed = JSON.parse(jsonStr); block = jsonStr; } catch {}
    }

    // XML tool_call tags
    if (!parsed) {
      const mx = text.match(/<tool_call>\s*<function=(\w+)>([\s\S]*?)<\/function>\s*<\/tool_call>/i);
      if (mx) {
        const args = {};
        const pr = /<parameter=(\w+)>\s*([\s\S]*?)\s*<\/parameter>/gi;
        let pm;
        while ((pm = pr.exec(mx[2])) !== null) {
          let v = pm[2].trim();
          if (!isNaN(v) && v !== '') v = Number(v);
          args[pm[1]] = v;
        }
        parsed = { action: mx[1], args };
        block = mx[0];
      }
    }

    if (parsed) {
      const action = parsed.action || parsed.tool || parsed.name || parsed.function;
      const args = parsed.args || parsed.arguments || parsed.parameters || {};
      if (action === 'done') return { type: 'done', message: args.message || 'Task completed.' };
      if (action) return { type: 'tool_call', tool: action, args, reasoning: text.replace(block, '').trim().substring(0, 150) };
    }

    // Implicit done
    if (/task.*(complete|done|finish)/i.test(text) || /i have (completed|finished)/i.test(text)) {
      return { type: 'done', message: text.substring(0, 300) };
    }

    console.warn('[LLM] Could not parse:', text.substring(0, 200));
    return { type: 'done', message: text.substring(0, 300) };
  }

  /**
   * Extract JSON by counting balanced braces (handles nested objects)
   */
  _extractJSON(text) {
    const start = text.indexOf('{');
    if (start === -1) return null;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (escape) { escape = false; continue; }
      if (ch === '\\') { escape = true; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (ch === '{') depth++;
      if (ch === '}') { depth--; if (depth === 0) return text.substring(start, i + 1); }
    }
    return null;
  }

  _sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
}

module.exports = { LLMService };
