<div align="center">

<img src="public/susi-icon.svg" width="132" alt="The SUSI AI icon: SUSI with her headset on orange">

# SUSI AI Assistant

**Say it. Your AI team does it.**

A Windows assistant that listens and talks in your language, with a team of four AI agents and 284 specialists<br>who research, compare, build and test whole projects while you watch them work in a small 2D house.

![Windows 10 and 11](https://img.shields.io/badge/Windows-10_%7C_11-3b82f6)
![Multi-language voice](https://img.shields.io/badge/Voice-multi--language-8b5cf6)
![A free AI key is enough](https://img.shields.io/badge/AI_key-free_one_is_enough-10b981)
![Early version](https://img.shields.io/badge/Status-early_version-f59e0b)

### [⬇ Download for Windows](https://github.com/Amarkumar2004/Desktop-Ai/raw/download/SUSI-AI-Assistant-Setup.exe) &nbsp;·&nbsp; [▶ Watch the video (60 s)](https://cdn.jsdelivr.net/gh/Amarkumar2004/Desktop-Ai@main/docs/media/susi-ai.mp4)

[What it can do](#what-it-can-do) · [How a project gets built](#how-a-project-gets-built) · [Install](#install) · [AI keys](#ai-keys) · [Offline AI](#offline-ai) · [Your data](#your-data) · [Build it yourself](#build-it-yourself)

<a href="https://cdn.jsdelivr.net/gh/Amarkumar2004/Desktop-Ai@main/docs/media/susi-ai.mp4"><img src="docs/media/preview.webp" width="100%" alt="SUSI AI in motion: talking, the four agents at work, Agent Town and the five steps of a project"></a>

</div>

Windows 10 or 11, 64-bit. Install it, create an account, paste your own AI key or let SUSI set up a free AI on your PC, and start.

> Early version. It can make mistakes. Check important answers, and try out what it builds before you rely on it.

## A look inside

**The dashboard.** Everything on one screen: your team, the voice, Agent Town, the news, your PC and your tasks. Whoever works lights up, and rides along the line to the microphone.

![The dashboard with four agents at work](docs/media/dashboard.webp)

| Your team | Agent Town |
| --- | --- |
| ![Every agent with its task and progress](docs/media/agents.webp) | ![The 2D house with 18 departments](docs/media/agent-town.webp) |
| **Code** | **Settings** |
| ![The Code page and the five steps of a project](docs/media/code.webp) | ![AI, voice, account and notifications on one page](docs/media/settings.webp) |

<sub>The pictures and the video show the real app with an example account, example tasks and example headlines.</sub>

## What it can do

| | |
| --- | --- |
| **Voice** | One click, or Ctrl+Alt+S in any app, and SUSI keeps listening. Talk in English, Spanish, French, Hindi, Bengali, Tamil or Telugu, and interrupt it any time. While the window is minimised, the face of SUSI stays at the top of the screen and shows when it listens: click it to talk. It carries out what you mean, reminds you, remembers what you tell it and says what is on your screen. Eight voices to choose from, or your own from ElevenLabs. |
| **Four agents** | You give every task to SUSI, the manager. A question goes to SPY, who researches real websites, a comparison to EURO, a design to the designers, and a whole project to everybody: LEX writes the code and SUSI tests it. Every part shows its live progress. |
| **284 specialists** | Developers, designers, testers, marketers, tax and legal experts and many more. SUSI calls the right ones for every project. You can also give a task to one of them directly, by hand or by voice. |
| **Agent Town** | A house in 2D with an office for the four agents, a cabin for the leader of each of the 18 departments, a coffee shop, a library and a test lab. Whoever has work sits down to it, brings the result to a colleague and shows the live progress. Click anybody to give the manager a task. |
| **Code page** | "Whole project" builds a complete website or tool from one request. "Quick code" writes, fixes, explains or improves single files. |
| **Your PC** | Opens apps, websites and songs, and controls windows and volume. Switched off until you allow it. |
| **News map** | The news of the last 24 hours on a world map, with the number of stories from each country. Click a country to read only its stories. |

## How a project gets built

1. **SUSI** turns your request into a list of things that must be true at the end, and calls the specialists who fit.
2. **SPY** sends them to different websites at the same time. They note what works there and where it comes from.
3. **EURO** lets three specialists plan different versions and scores them. You can also pick the design yourself.
4. **LEX** gets advice from the specialists of the subject. Then all files are written, one after the other.
5. **SUSI** opens the result in a hidden window and clicks through it like a visitor, while specialists read the code. Problems go back to LEX, for up to three rounds.

Every step is divided into small parts with one person for each. The Workflow tab of a project shows them live.

| Team | Specialists | AI answers for a project | When |
| --- | --- | --- | --- |
| Large | 18 | about 25 | FreeLLMAPI or two free AI services are connected |
| Small | 9 | about 15 | otherwise |

You can also choose the size yourself on the Code page. Specialists for outside programs and accounts, such as Unity or Instagram, give advice, texts and code. They do not log in anywhere.

You get a live preview, all files, the research with links, the test results and a ZIP. Projects are plain HTML, CSS and JavaScript that open in any browser. Servers, logins and payments are not part of them.

## Install

1. Download [SUSI-AI-Assistant-Setup.exe](https://github.com/Amarkumar2004/Desktop-Ai/raw/download/SUSI-AI-Assistant-Setup.exe) and open it. No administrator rights are needed.
2. The file is not signed, so Windows SmartScreen warns about an unknown publisher. Compare it with the published [.sha256](https://github.com/Amarkumar2004/Desktop-Ai/blob/download/SUSI-AI-Assistant-Setup.exe.sha256) before you continue:
   ```powershell
   Get-FileHash .\SUSI-AI-Assistant-Setup.exe -Algorithm SHA256
   ```
3. Create an account and confirm it with the link in the e-mail.
4. A setup in four steps follows:
   1. **AI**: paste a key. SUSI recognises whose key it is, checks it and shows the models it can use. Instead of that, or in addition, SUSI sets up a [free AI on your PC](#offline-ai).
   2. **Voice**: choose the language and the voice, and test the microphone and the speaker.
   3. **PC control**: choose what SUSI may do on your PC.
   4. **Finish**: everything at a glance. All of it can be changed later in the settings.

SUSI tells you when there is a newer version. Close SUSI before you open the new setup file. Your account, keys and tasks stay.

## AI keys

| Free to start | Paid or trial credit |
| --- | --- |
| Google Gemini, Groq, OpenRouter (`:free` models), NVIDIA and Cohere (trial use), [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) on your own PC | OpenAI, Anthropic, DeepSeek, xAI, Mistral, Cerebras, Together AI, Fireworks AI, Hugging Face, Ollama Cloud, Vertex AI, any other service with an OpenAI-compatible address |

- The live voice needs a Google Gemini key; a free one is enough. With any other key the simple voice answers, one sentence at a time. It can do the same things.
- To understand speech, the simple voice needs a key of FreeLLMAPI, Groq, Google Gemini or OpenAI. With FreeLLMAPI alone SUSI hears, thinks and sees your screen, and with a Google key in that app it also has a natural voice.
- Free keys have daily limits. When a model is busy or used up, SUSI goes on with the next one.
- A ChatGPT Plus subscription does not include an API key.

### Your own voice from ElevenLabs

With an [ElevenLabs key](https://elevenlabs.io/app/developers/api-keys) and the ID of a voice or an agent, SUSI speaks with that voice, live or simple. Add both under AI Providers, in the list of voices on the dashboard, or in the setup.

- Allow the key Text to Speech and Voices (Read), for the ID of an agent also ElevenAgents (Read). A new key is allowed nothing at first.
- From an agent SUSI takes only the voice. What she says and does stays her own.
- Voices of the ElevenLabs library need a paid plan there. Every sentence uses credits of your ElevenLabs account.
- When ElevenLabs cannot speak, for example because the credits are used up, SUSI goes on with another voice and tells you why.

## Offline AI

SUSI can also think without internet, with a free model that runs on your PC through [Ollama](https://ollama.com). She looks at the memory, the graphics card and the free space, and suggests the model that fits best. One button installs Ollama, downloads the model and tries it out, while you go on working.

<img src="docs/media/offline-ai.webp" width="520" alt="The Offline AI window: what this PC has, and the model that fits it best">

| Model | Download | Fits a PC with |
| --- | --- | --- |
| `qwen3.5:0.8b` | 1.3 GB | 4 GB of memory |
| `qwen3.5:2b` | 2.7 GB | 8 GB of memory |
| `qwen3.5:4b` | 3.3 GB | 16 GB of memory |
| `qwen3.5:9b` | 6.6 GB | 16 GB of memory and 8 GB of graphics memory |
| `qwen3.5:27b` | 17.5 GB | 32 GB of memory and 24 GB of graphics memory |

- Open it under Settings, AI, Offline AI. Choosing the mode Offline opens it too, as long as there is no model on the PC.
- Ollama itself is a download of 2.1 GB and comes through the Windows Package Manager. Models that you already have in Ollama are offered as well.
- In the mode Offline, SUSI only uses the AI on your PC. In the mode Auto she takes it when no key is connected.
- A small model knows less than an AI with a key and makes more mistakes. To understand your voice SUSI needs a key and internet, so in the mode Offline you write to her. News and research need internet too.

## Your data

- Keys are stored encrypted in your account (Supabase Vault). Other accounts cannot read them.
- What you say or type goes to the AI service whose key you use. While the live voice is on, the microphone sound goes to Google. It switches itself off after 15 minutes without use.
- With a voice from ElevenLabs, the text of what SUSI says goes there. Your microphone sound does not.
- Notes and reminders stay on your PC. When you ask what is on your screen, one picture of it goes to the AI service; it is not kept.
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

A new version is out when its setup file, the `.sha256` and `version.json` are on the branch `download`. The installed apps read `version.json` and offer the new version:

```json
{ "version": "0.1.25", "notes": ["What is new, in one short line"] }
```

## Questions and ideas

Something does not work, or something is missing? [Open an issue](https://github.com/Amarkumar2004/Desktop-Ai/issues) and say what you did, what happened and which version you have (it stands next to the name in the app). Please never paste an AI key there. If SUSI is useful to you, a star helps others find it.

## Credits

- Agent Town grew out of [agent-town](https://github.com/geezerrrr/agent-town) by geezerrrr (MIT according to its README), including the office, its pictures and its music.
- The professions of the specialists come from [agency-agents](https://github.com/msitarzewski/agency-agents) by Michael Sitarzewski (MIT, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
- Weather data by [Open-Meteo.com](https://open-meteo.com/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
- Country positions from [Natural Earth](https://www.naturalearthdata.com/) (public domain).
- Pixel font: [Ark Pixel](https://github.com/TakWolf/ark-pixel-font).
