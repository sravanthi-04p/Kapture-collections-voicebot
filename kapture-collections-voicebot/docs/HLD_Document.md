# High-Level Design: "Maya" — Kapture Finance Outbound Collections Voicebot

## 1. Pipeline & Latency Budget

**Flow:** Telephony (SIP/PSTN) → STT (Deepgram Nova-2) → Orchestrator/LLM (GPT-4o via Vapi) → TTS (ElevenLabs/Cartesia) → Telephony Output

```mermaid
sequenceDiagram
    autonumber
    actor Customer
    participant Telephony as Telephony / SIP
    participant Vapi as Vapi Engine
    participant STT as Deepgram STT
    participant LLM as GPT-4o (Orchestrator)
    participant Server as Mock Webhook API
    participant TTS as ElevenLabs TTS

    Customer->>Telephony: Answers Call
    Telephony->>Vapi: Stream Audio
    Vapi->>STT: Real-time Audio Stream
    STT-->>Vapi: Transcribed Text Stream

    rect rgb(240, 240, 240)
        note over Vapi, LLM: Auth Phase (No Debt Disclosed)
        Vapi->>LLM: Send Conversation State + Transcript
        LLM-->>Vapi: Request Verification ("Provide last 4 digits of PAN")
        Vapi->>TTS: Synthesize Speech
        TTS-->>Customer: Play Audio
        Customer->>Vapi: Speaks ("1-2-3-4")
        Vapi->>LLM: Transcript ("1234")
        LLM->>Server: Tool Call: verify_customer(account_id, "1234")
        Server-->>LLM: Response: { verified: true, customer_name: "Rahul Sharma" }
    end

    rect rgb(220, 245, 220)
        note over Vapi, LLM: Collections & Negotiation Phase
        LLM-->>Vapi: Disclose Debt & Ask PTP
        Vapi->>TTS: Audio Output ("₹8,499 overdue by 12 days...")
        TTS-->>Customer: Play Audio
        Customer->>Vapi: "I will pay this Friday."
        LLM->>Server: Tool Call: log_promise_to_pay(date: "2026-08-14", amount: 8499)
        Server-->>LLM: Response: { status: "SUCCESS", ptp_id: "PTP-9921" }
        LLM->>Server: Tool Call: send_payment_link(channel: "SMS")
        Server-->>LLM: Response: { link_sent: true }
    end

    LLM-->>Vapi: Final Polite Goodbye
    Vapi->>Customer: End Call
```

### Latency Budget Table

| Hop | Component | Target Latency |
|---|---|---|
| 1 | Network / Telephony ingress | ~200 ms |
| 2 | STT (Deepgram Nova-2) | ~200 ms |
| 3 | LLM first-byte (GPT-4o, temp 0.1) | ~400 ms |
| 4 | TTS synthesis (ElevenLabs/Cartesia) | ~300 ms |
| 5 | Network / Telephony egress | included above |
| **Total round-trip** | | **< 1.2 s** |

Mitigations if budget is exceeded: enable streaming TTS (speak-as-generated), use `gpt-4o-mini` for lower first-byte latency, keep tool-call payloads minimal, and cache the account lookup at call start.

## 2. State Machine

**States:** `INIT → AUTH_PENDING → AUTHENTICATED → NEGOTIATION → PTP_COLLECTED / ESCALATED → CALL_ENDED`

| State | Entry Condition | Allowed Actions | Exit Condition |
|---|---|---|---|
| `INIT` | Call connects | Greeting, ask for target customer | Customer confirmed present |
| `AUTH_PENDING` | Greeting acknowledged | Ask for PAN/DOB, call `verify_customer` | `verify_customer` returns `verified: true` |
| `AUTHENTICATED` | Verification success | Disclose debt, ask intent | Customer states intent (pay / dispute / hardship / already paid) |
| `NEGOTIATION` | Intent identified | Negotiate PTP date/amount or route to escalation | PTP captured or escalation triggered |
| `PTP_COLLECTED` | `log_promise_to_pay` success | Send payment link, confirm | Move to wrap-up |
| `ESCALATED` | `escalate_to_agent` called | Hand-off messaging | Move to wrap-up |
| `CALL_ENDED` | `mark_disposition` called | None (terminal) | — |

**Hard rule:** Transition out of `AUTH_PENDING` into `AUTHENTICATED` is strictly locked behind a successful `verify_customer(status: success)` tool response — the LLM is instructed never to advance state or mention debt terms until this tool result is received.

## 3. Intents & Entities Table

| Intent | Trigger Examples | Resulting Tool Call |
|---|---|---|
| `Confirm_Identity` | "Yes, this is Rahul" | — (advances to AUTH_PENDING) |
| `Promise_To_Pay` | "I'll pay Friday" | `log_promise_to_pay`, `send_payment_link` |
| `Hardship_Claim` | "I lost my job" | `escalate_to_agent(reason=HARDSHIP_REQUEST)` |
| `Dispute_Debt` | "I never took this loan" | `escalate_to_agent(reason=DISPUTE)` |
| `Already_Paid` | "I paid yesterday via UPI" | `mark_disposition(status=ALREADY_PAID)` |
| `Request_DNC` | "Stop calling me" | `mark_disposition(status=DO_NOT_CALL)` |
| `Wrong_Person` | "Wrong number" | `mark_disposition(status=WRONG_PERSON)` |

**Entities:** `PTP_Date` (ISO-8601), `PTP_Amount` (Number), `Hardship_Reason` (String), `Verification_Code` (String).

## 4. Tool / API Specifications

Five tools are exposed to the LLM via Vapi's function-calling interface (full JSON schemas in `vapi/tool_definitions.json`, mock implementation in `mock-server/server.js`):

| Tool | Purpose | Key Params |
|---|---|---|
| `verify_customer` | Authenticate caller before any disclosure | `account_id`, `verification_code` |
| `log_promise_to_pay` | Record PTP commitment | `account_id`, `ptp_date`, `amount` |
| `send_payment_link` | Trigger SMS/WhatsApp payment link | `account_id`, `channel` |
| `escalate_to_agent` | Route hardship/dispute to human | `account_id`, `reason` |
| `mark_disposition` | Log final call outcome | `account_id`, `status`, `notes` |

## 5. Auth & Data Safety Protocols

- PII is masked in all logs (e.g., `Rahul S****` instead of full name; only last 4 digits of any ID are ever referenced, never stored in plaintext logs).
- Zero mention of "overdue," "loan," "EMI," or "Kapture Finance debt" prior to a successful `verify_customer` response — enforced at the prompt level (see `vapi/system_prompt.txt`, Rule 1) and spot-checked by `TC-001` / `TC-006` in the test matrix.
- Verification codes are transmitted only over the Vapi↔webhook HTTPS channel and are not persisted beyond the mock in-memory session.

## 6. Compliance & Guardrails

- **RBI Fair Practices Code adherence:** calling window enforced at 08:00–19:00 local time (to be configured at the telephony/campaign-scheduling layer, outside the LLM's control, since the LLM cannot be trusted to self-enforce call timing).
- **Hallucination prevention:** the agent is explicitly barred from offering unauthorized waivers greater than 10% of the outstanding amount, and from promising loan restructuring — both must route to `escalate_to_agent`.
- **Tone constraints:** no threats, no raised tone, no repeated pressure after a customer declines — modeled via the "calm, firm, supportive" instruction and the single-warning abuse-handling rule.
- **Opt-out compliance:** any DNC request is honored immediately and unconditionally within the same turn.

## 7. Edge Cases Matrix

| Edge Case | Trigger | Agent Behavior |
|---|---|---|
| Abusive user | Insults / shouting | 1 calm warning → soft hangup, log `NO_RESPONSE` with note |
| Silent user / voicemail | No speech detected | 2 re-prompts → hangup, log `NO_INPUT`/`NO_RESPONSE` |
| Mid-call language switch | English ↔ Hindi | Prompt fallback switch, preserve state and entity extraction |
| Failed verification | Wrong code twice | End call, no debt disclosed, log `NO_RESPONSE` |
| Wrong number | Not the target customer | Apologize, no disclosure, log `WRONG_PERSON` |
| Dispute | Customer denies debt | Escalate, no argument |
| Hardship | Financial distress cited | Empathize, escalate, no unauthorized waiver |

## 8. Observability Metrics

| Metric | Definition |
|---|---|
| **Containment Rate** | % of calls resolved without human escalation |
| **PTP Rate** | % of calls ending in a valid promise-to-pay |
| **First Call Resolution (FCR)** | % of calls ending in a valid, unambiguous disposition |
| **Auth Success Rate** | % of calls where `verify_customer` succeeds within 2 attempts |
| **Average Latency** | Rolling average of end-to-end round-trip per turn |
| **Escalation Rate** | % of calls routed to `escalate_to_agent` (by reason) |

These would be computed from the `mark_disposition` and `end-of-call-report` events logged by the mock server (see `/debug/call-log` endpoint) in a real deployment, aggregated into a dashboard (e.g., a simple Grafana/Sheets pull from a persisted DB instead of the in-memory mock store).
