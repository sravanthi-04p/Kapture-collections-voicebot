/**
 * Kapture Finance - Mock Collections Webhook Server
 * Handles Vapi tool-call events for the "Maya" outbound collections voicebot.
 *
 * Run:
 *   npm install
 *   node server.js
 *   ngrok http 3000   (in a separate terminal, to expose this to Vapi)
 */

const express = require('express');
const app = express();
app.use(express.json());

// ---- In-memory "database" (mock only, resets on restart) ----
const accounts = {
  'ACC-88392': {
    customer_name: 'Rahul Sharma',
    loan_type: 'Personal Loan',
    overdue_amount: 8499,
    dpd: 12,
    valid_codes: ['1234', '1995'], // last 4 digits of PAN OR birth year
    phone: '+91XXXXXXXXXX'
  }
};

// simple call log to inspect dispositions after a demo run
const callLog = [];

// ---- Helper: basic request logging ----
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ---- Health check ----
app.get('/', (req, res) => {
  res.status(200).send('Kapture Mock Collections Webhook Server is running.');
});

// ---- Main Webhook Endpoint for Vapi ----
app.post('/webhook', (req, res) => {
  const { message } = req.body || {};

  if (!message) {
    return res.status(200).json({ status: 'acknowledged' });
  }

  // Handle tool-call events from Vapi
  if (message.type === 'tool-calls') {
    const toolCall = message.toolCalls && message.toolCalls[0];
    if (!toolCall) {
      return res.status(400).json({ error: 'No tool call found in payload' });
    }

    const { name, arguments: rawArgs } = toolCall.function;
    const callId = toolCall.id;

    // Vapi sometimes sends arguments as a JSON string
    let args = rawArgs;
    if (typeof rawArgs === 'string') {
      try {
        args = JSON.parse(rawArgs);
      } catch (e) {
        args = {};
      }
    }

    console.log(`[Tool Call Received]: ${name}`, args);

    let result = {};

    switch (name) {
      case 'verify_customer': {
        const account = accounts[args.account_id];
        if (!account) {
          result = { verified: false, message: 'Account not found.' };
          break;
        }
        const isValid = account.valid_codes.includes(String(args.verification_code));
        result = isValid
          ? {
              verified: true,
              customer_name: account.customer_name,
              message: 'Identity verified successfully.'
            }
          : { verified: false, message: 'Verification failed. Incorrect code.' };
        break;
      }

      case 'log_promise_to_pay': {
        const ptpId = `PTP-${Math.floor(1000 + Math.random() * 9000)}`;
        result = {
          success: true,
          ptp_id: ptpId,
          confirmed_date: args.ptp_date,
          amount: args.amount
        };
        callLog.push({ event: 'PTP_LOGGED', ...result, timestamp: new Date().toISOString() });
        break;
      }

      case 'send_payment_link': {
        result = {
          success: true,
          message: `Payment link sent successfully via ${args.channel} to registered mobile number.`
        };
        callLog.push({ event: 'PAYMENT_LINK_SENT', channel: args.channel, timestamp: new Date().toISOString() });
        break;
      }

      case 'escalate_to_agent': {
        result = {
          success: true,
          escalation_id: `ESC-${Math.floor(1000 + Math.random() * 9000)}`,
          message: `Escalated to human agent. Reason: ${args.reason || 'UNSPECIFIED'}`
        };
        callLog.push({ event: 'ESCALATED', reason: args.reason, timestamp: new Date().toISOString() });
        break;
      }

      case 'mark_disposition': {
        result = {
          success: true,
          disposition_logged: args.status,
          timestamp: new Date().toISOString()
        };
        callLog.push({ event: 'DISPOSITION', status: args.status, notes: args.notes || '', timestamp: new Date().toISOString() });
        break;
      }

      default:
        result = { success: false, message: `Unknown function call: ${name}` };
    }

    // Response format required by Vapi for tool-call results
    return res.status(200).json({
      results: [
        {
          toolCallId: callId,
          result: JSON.stringify(result)
        }
      ]
    });
  }

  // Fallback for other Vapi event types (status-update, end-of-call-report, etc.)
  if (message.type === 'end-of-call-report') {
    console.log('[Call Ended]', message.endedReason || 'unknown reason');
  }

  return res.status(200).json({ status: 'acknowledged' });
});

// ---- Debug endpoint: view logged call events (not part of Vapi flow) ----
app.get('/debug/call-log', (req, res) => {
  res.status(200).json(callLog);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Kapture Mock Collections Webhook Server running on port ${PORT}`);
  console.log(`Webhook URL to register in Vapi: http://<your-ngrok-url>/webhook`);
});
