# Kapture Finance — "Maya" Outbound Collections Voicebot

Automated outbound Voice AI collections agent built on Vapi.ai, with a mock Node.js/Express
webhook backend for tool execution.

## What's included (ready to use)

| Path | Status |
|---|---|
| `mock-server/server.js` | **Working code.** Express server handling all 5 Vapi tool calls. |
| `mock-server/package.json` | **Working.** `npm install && npm start` runs it. |
| `vapi/system_prompt.txt` | **Ready.** Paste directly into Vapi's system prompt field. |
| `vapi/tool_definitions.json` | **Ready.** Tool schemas to register in Vapi — just replace the placeholder `server.url` with your ngrok URL. |
| `docs/HLD_Document.md` | **Complete.** All 8 required HLD sections + Mermaid diagram. |
| `tests/test_cases.json` | **Complete.** 10 test cases covering happy path + edge cases. |

## What you still need to do manually (can't be scripted)

Vapi assistant configuration lives in their web dashboard — there's no code for this part:

1. Sign up at vapi.ai (free tier).
2. Create a Blank Template assistant.
3. Set Transcriber → Deepgram, model `nova-2`.
4. Set Model → OpenAI `gpt-4o` (or `gpt-4o-mini`), temperature `0.1`.
5. Set Voice → ElevenLabs/Cartesia, pick a professional female voice.
6. Paste `vapi/system_prompt.txt` into the system prompt field.
7. Set First Message to the greeting line (also in the system prompt).
8. Go to the **Tools** tab, import `vapi/tool_definitions.json`, and point each tool's webhook URL to your live server (see below).
9. Test via Vapi's Web Call feature using the scenarios in `tests/test_cases.json`.
10. Record a 2–4 min demo (Loom/OBS) showing the happy path (TC-004) and one edge case (TC-002 or TC-005 work well).

## Running the mock server locally

```powershell
cd mock-server
npm install
npm start
```

Server runs on `http://localhost:3000`. In a second terminal, expose it:

```powershell
ngrok http 3000
```

Copy the `https://xxxx.ngrok-free.app` URL ngrok gives you, and:
- Replace every `YOUR-NGROK-SUBDOMAIN.ngrok-free.app` in `vapi/tool_definitions.json` with it.
- Paste `https://xxxx.ngrok-free.app/webhook` as the webhook URL in Vapi's Tools tab.

Test it's alive: open `http://localhost:3000/` in a browser — should say "Kapture Mock Collections Webhook Server is running."

Debug endpoint to see everything the bot logged during a call: `GET http://localhost:3000/debug/call-log`

## Mock verification codes

The mock `verify_customer` accepts either of these as valid for account `ACC-88392` (Rahul Sharma, ₹8,499, 12 days overdue):
- Last 4 digits: `1234`
- Birth year: `1995`

Anything else returns `verified: false`.

## Architecture

See `docs/HLD_Document.md` for the full design — pipeline diagram, state machine, tool specs,
compliance rules, edge cases, and observability metrics.

## Design choices

- **In-memory mock store** instead of a real DB — keeps the assignment self-contained and fast to run; swap for Postgres/Mongo in production.
- **Single account hardcoded** (`ACC-88392`) to match the assignment's test persona (Rahul Sharma). Extending to multiple accounts just means adding more entries to the `accounts` object in `server.js`.
- **State enforcement lives in the prompt, not the server** — the mock server is stateless per tool call (as Vapi's webhook model expects); the LLM tracks conversation state, and the server just answers each tool call truthfully. This mirrors how Vapi actually works.
- **Temperature 0.1** on the LLM to minimize improvised offers/waivers that would break compliance.

## Known limitations / future enhancements

- No persistent database — call log resets when the server restarts.
- No real SMS/WhatsApp integration — `send_payment_link` is mocked and always "succeeds."
- No real identity verification against a KYC system — verification codes are hardcoded for the demo.
- Calling-window enforcement (08:00–19:00) is a compliance rule that would need to live in the outbound dialer/campaign scheduler, not the bot itself, since the LLM can't verify wall-clock time reliably.
- Multi-account support and a real disposition dashboard would be the next build-out steps beyond this assignment's scope.
