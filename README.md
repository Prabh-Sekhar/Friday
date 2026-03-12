# ⚡ Friday — AI Browser Assistant

> A Chrome extension that lets you control your browser with natural language. Type a command, and Friday uses AI to execute it.

## What It Does

Friday is a Chrome extension with a simple text input. Describe what you want the browser to do in plain English (or any supported language), and the AI will:

- Navigate to websites
- Search for content
- Click buttons and links
- Fill out forms
- Read and extract page content
- And much more...

**Example:** *"Go to YouTube and find a relaxing music playlist for studying"*

Friday will navigate to YouTube, search for study playlists, and find one for you — all automatically.

---

## Architecture

```
Extension Popup → Service Worker → AI Backend (Node.js) → Gemini API
                       ↕
              Chrome DevTools Protocol
                (Browser Control)
```

---

## Quick Start

### 1. Get a Gemini API Key

Get a free API key at [Google AI Studio](https://aistudio.google.com/apikey).

### 2. Configure the Backend Server

```bash
cd server

# Add your API key
echo 'GEMINI_API_KEY=your_key_here' > .env
echo 'PORT=3000' >> .env
echo 'LLM_MODEL=gemini-2.0-flash' >> .env

# Install dependencies & start
npm install
npm start
```

You should see:
```
⚡ Friday AI Server running on http://localhost:3000
```

### 3. Load the Chrome Extension

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **"Load unpacked"**
4. Select the `extension/` folder from this project
5. Pin the Friday extension to your toolbar

### 4. Use It!

1. Click the Friday ⚡ extension icon
2. Type a command like: *"Go to twitter and find trending topics"*
3. Click **Run** and watch Friday work!

---

## Project Structure

```
Friday/
├── extension/                    # Chrome Extension (Manifest V3)
│   ├── manifest.json             # Permissions & configuration
│   ├── popup/                    # Extension popup UI
│   │   ├── popup.html
│   │   ├── popup.css
│   │   └── popup.js
│   ├── background/
│   │   └── background.js         # Service worker (orchestrator)
│   ├── content/
│   │   └── content.js            # Content script (DOM access)
│   ├── lib/
│   │   ├── browser-controller.js # Chrome DevTools Protocol wrapper
│   │   ├── ai-client.js          # Backend API client
│   │   └── tools.js              # Tool definitions & executors
│   └── icons/
│
├── server/                       # AI Backend (Node.js + Express)
│   ├── server.js                 # Entry point
│   ├── routes/agent.js           # Agent API endpoint
│   ├── services/
│   │   ├── llm-service.js        # Gemini API integration
│   │   ├── prompt-builder.js     # System prompts & tool schemas
│   │   └── conversation.js       # Chat history management
│   └── .env                      # API keys (gitignored)
│
└── README.md
```

---

## Supported Languages

Friday can respond in: English, हिन्दी, বাংলা, Español, Français, Deutsch, 日本語, 한국어, 中文, العربية, Português, Русский

---

## Tech Stack

| Layer | Technology |
|---|---|
| Extension UI | HTML, CSS, JavaScript |
| Browser Control | Chrome DevTools Protocol (`chrome.debugger`) |
| AI Backend | Node.js + Express |
| LLM | Google Gemini 2.0 Flash |
| State | `chrome.storage.local` |

---

## How It Works

1. **You type** a natural language command in the popup
2. **The extension** sends it to the local AI backend server
3. **The AI** (Gemini) decides what browser action to take
4. **The extension** executes the action using Chrome DevTools Protocol
5. **The result** is sent back to the AI, which decides the next step
6. **This loops** until the task is complete (max 20 steps)

This is called an **agentic loop** — the AI reasons, acts, observes, and repeats.

---

## Important Notes

- The backend server must be running locally for the extension to work
- Chrome will show an infobar "Extension is debugging this tab" when Friday is active — this is expected
- Your API key never leaves your machine (it stays in the local server)
