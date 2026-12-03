# Setting up the local AI tutor (Ollama)

The AI OA Practice tutor runs entirely on your machine through [Ollama](https://ollama.com).
No account, API key or cloud service is involved, and your code is never sent anywhere
else. Everything in AI OA Practice except the tutor works without Ollama.

## 1. Install Ollama

Download it from <https://ollama.com/download> (Windows, macOS, Linux). On Linux:

```bash
curl -fsSL https://ollama.com/install.sh | sh
```

## 2. Download a model

AI OA Practice never downloads models for you. Pick one that fits your hardware:

| Your machine | Suggested starting point |
| --- | --- |
| 8 GB RAM, no GPU | a 1.5B–3B coding model, e.g. `qwen2.5-coder:1.5b` or `qwen2.5-coder:3b` |
| 16 GB RAM or a 6–8 GB GPU | a 7B–8B model, e.g. `qwen2.5-coder:7b` or `llama3.1:8b` |
| 32 GB RAM or a 12 GB+ GPU | a 14B model, e.g. `qwen2.5-coder:14b` |

```bash
ollama pull qwen2.5-coder:7b
```

These are suggestions, not requirements: any chat model installed in Ollama can be used.
Smaller models answer faster but follow the tutoring rules less reliably (AI OA Practice's
response checks compensate for some of that).

## 3. Start the Ollama service

The desktop app starts it automatically. Otherwise run:

```bash
ollama serve
```

It listens on `http://localhost:11434`, AI OA Practice's default endpoint.

## 4. Select the model in AI OA Practice

* VS Code: run **AI OA Practice: Select AI Model** from the Command Palette.
* CLI: `oa-practice ai models`, then `oa-practice ai use qwen2.5-coder:7b`.

## 5. Verify the connection

* VS Code: **AI OA Practice: Check Dependencies (Doctor)** shows the Ollama version and model.
* CLI: `oa-practice ai status`.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| `oaPractice.ai.enabled` | `true` | Turn the tutor off entirely |
| `oaPractice.ai.endpoint` | `http://localhost:11434` | Ollama URL; must be on this machine unless the next setting is on |
| `oaPractice.ai.allowNonLocalEndpoint` | `false` | Allow an Ollama server elsewhere (your code is sent to it) |
| `oaPractice.ai.model` | empty | Installed model to use |
| `oaPractice.ai.temperature` | `0.2` | Sampling temperature |
| `oaPractice.ai.contextTokens` | `8192` | Context window requested from Ollama (`num_ctx`) |
| `oaPractice.ai.maxResponseTokens` | `900` | Maximum answer length (`num_predict`) |
| `oaPractice.ai.streaming` | `true` | Stream answers as they are generated |
| `oaPractice.ai.validateResponses` | `true` | Check answers against the tutoring policy |
| `oaPractice.ai.maxCodeBlockLines` | `14` | Longest code block the tutor may show |
| `oaPractice.ai.sensitivePaths` | `[]` | Extra paths never sent to the model |

## Troubleshooting

* **"Could not reach Ollama"** – start `ollama serve` (or the Ollama app) and check the
  endpoint setting.
* **"The model ... is not installed"** – run `ollama list` and pick one of those names.
* **Answers are slow** – try a smaller model, or lower `oaPractice.ai.contextTokens`.
* **Answers are cut off** – raise `oaPractice.ai.maxResponseTokens`.
