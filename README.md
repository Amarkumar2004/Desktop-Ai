# SUSI AI Assistant

A Windows assistant that listens and talks in natural Hindi, with a team of four AI agents that research, compare, build and test whole projects while you watch them work in a small 2D office.

### [Download SUSI-AI-Assistant-Setup.exe](https://github.com/Amarkumar2004/Desktop-Ai/raw/download/SUSI-AI-Assistant-Setup.exe)

Windows 10 or 11, 64-bit. Install it, create an account, paste your own AI key, and start.

> Early version. It can make mistakes. Check important answers, and try out what it builds before you rely on it.

## What it can do

| | |
| --- | --- |
| **Voice** | One click and SUSI keeps listening. Talk in Hindi, Hinglish or English and interrupt it any time. Eight voices to choose from. |
| **Four agents** | SPY researches real websites, EURO compares the options, LEX writes the code, SUSI plans and tests. Every task shows its live progress. |
| **Agent Town** | The agents and their helpers sit in a 2D office. Whoever has work walks to the right place and shows what they are doing. |
| **Code page** | "Whole project" builds a complete website or tool from one request. "Quick code" writes, fixes, explains or improves single files. |
| **Your PC** | Opens apps, websites and songs, and controls windows and volume. Switched off until you allow it. |
| **News map** | Current news on a world map. A dotted line joins countries that appear in the same story. |

## How a project gets built

1. **SUSI** turns your request into a list of things that must be true at the end.
2. **SPY** sends three helpers to different websites. They note what works there and where it comes from.
3. **EURO** lets three helpers design different versions and scores them. You can also pick the design yourself.
4. **LEX** writes all files.
5. **SUSI** opens the result in a hidden window, clicks through it like a visitor and sends problems back to LEX, for up to three rounds.

You get a live preview, all files, the research with links, the test results and a ZIP. Projects are plain HTML, CSS and JavaScript that open in any browser. Servers, logins and payments are not part of them.

## Install

1. Download [SUSI-AI-Assistant-Setup.exe](https://github.com/Amarkumar2004/Desktop-Ai/raw/download/SUSI-AI-Assistant-Setup.exe) and open it. No administrator rights are needed.
2. The file is not signed, so Windows SmartScreen warns about an unknown publisher. Compare it with the published [.sha256](https://github.com/Amarkumar2004/Desktop-Ai/blob/download/SUSI-AI-Assistant-Setup.exe.sha256) before you continue:
   ```powershell
   Get-FileHash .\SUSI-AI-Assistant-Setup.exe -Algorithm SHA256
   ```
3. Create an account and confirm it with the link in the e-mail.
4. Paste an AI key. SUSI recognises whose key it is and shows the models it can use.

## AI keys

| Free to start | Paid or trial credit |
| --- | --- |
| Google Gemini, Groq, OpenRouter (`:free` models), NVIDIA and Cohere (trial use), [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) on your own PC | OpenAI, Anthropic, DeepSeek, xAI, Mistral, Cerebras, Together AI, Fireworks AI, Hugging Face, Ollama Cloud, Vertex AI, any other service with an OpenAI-compatible address |

- The live voice needs a Google Gemini key; a free one is enough. With other services SUSI uses a simpler voice.
- Free keys have daily limits. When a model is busy or used up, SUSI goes on with the next one.
- A ChatGPT Plus subscription does not include an API key.

## Your data

- Keys are stored encrypted in your account (Supabase Vault). Other accounts cannot read them.
- What you say or type goes to the AI service whose key you use. While the live voice is on, the microphone sound goes to Google. It switches itself off after 15 minutes without use.
- Websites and tools that the agents build run in a sealed preview without access to your PC or your account.

## Build it yourself

You need Windows with Node.js 24, Rust and the Visual Studio Build Tools (C++ and Windows SDK), plus a [Supabase](https://supabase.com) project.

1. Copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
2. Run the files in `supabase/migrations` in your Supabase project, oldest first.
3. Then:

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # all tests
npm run desktop:build  # the Windows installer
```

The desktop build only takes the two public Supabase values from `.env.local`. Private keys never go into the installer.

## Credits

- Agent Town grew out of [agent-town](https://github.com/geezerrrr/agent-town) by geezerrrr (MIT according to its README), including the office, its pictures and its music.
- Weather data by [Open-Meteo.com](https://open-meteo.com/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- Country positions from [Natural Earth](https://www.naturalearthdata.com/) (public domain).
- Pixel font: [Ark Pixel](https://github.com/TakWolf/ark-pixel-font).
