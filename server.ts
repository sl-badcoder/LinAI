import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { config } from 'dotenv';
import OpenAI from 'openai';
import { Ajv } from 'ajv';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ConfirmationGate, Ledger, MODELS } from './explorer.js';
import { buildLinaiDemo } from './src/simulation/linai-demo.js';
import { buildChatDemo } from './src/simulation/chat-demo.js';

const root = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(root, '.env') });
const port = Number(process.env.PORT || 3210);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be between 1024 and 65535.');
const origin = `http://127.0.0.1:${port}`;
const csrf = randomUUID();
const ledger = new Ledger(resolve(process.env.EXPLORER_DATA_DIR || resolve(root, '.data'), 'usage.json'));
const snapshot = JSON.parse(readFileSync(resolve(root, 'mcp-tools.snapshot.json'), 'utf8')).result.tools;
const ajv = new Ajv({ strict: false, allErrors: true });
type Tool = { name: string; description?: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> };
type Session = { client?: Client; transport?: StreamableHTTPClientTransport; tools: Tool[]; live: boolean; gate: ConfirmationGate; busy: boolean; seen: number };
const sessions = new Map<string, Session>();
let aiBusy = false;
const safeError = 'Request failed. Check connectivity, credentials and model access. No automatic retries were made. If an action timed out, check its state before trying again.';
const gateway = process.env.LLM_GW_API_KEY ? new OpenAI({ apiKey: process.env.LLM_GW_API_KEY,
  baseURL: process.env.LLM_BASE_URL || 'https://llm.orange.sixt.com/v1', timeout: 60_000, maxRetries: 0 }) : null;

function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function body(req: IncomingMessage) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('Expected application/json.');
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 128_000) throw new Error('Request is too large.');
  }
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
  return value;
}
function browserSession(req: IncomingMessage, res: ServerResponse): Session {
  let id = req.headers.cookie?.match(/(?:^|;\s*)explorer=([a-f0-9-]+)/)?.[1];
  if (!id || !sessions.has(id)) {
    id = randomUUID();
    sessions.set(id, { tools: snapshot, live: false, gate: new ConfirmationGate(), busy: false, seen: Date.now() });
    res.setHeader('Set-Cookie', `explorer=${id}; HttpOnly; SameSite=Strict; Path=/`);
  }
  const session = sessions.get(id)!;
  session.seen = Date.now();
  return session;
}
async function refreshTools(client: Client): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const page = await client.listTools({ cursor }, { timeout: 60_000 });
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error('Repeated tool cursor.');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return tools;
}
async function connect(session: Session, refresh = false) {
  if (session.client) {
    if (refresh) {
      try { session.tools = await refreshTools(session.client); }
      catch { throw new Error(safeError); }
    }
    return;
  }
  const headers: Record<string, string> = {};
  if (process.env.MCP_API_KEY) headers.Authorization = `Bearer ${process.env.MCP_API_KEY}`;
  const transport = new StreamableHTTPClientTransport(new URL(process.env.MCP_URL || 'https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp'), {
    requestInit: { headers },
  });
  const client = new Client({ name: 'sixt-explorer', version: '1.0.0' });
  try {
    await client.connect(transport, { timeout: 60_000 });
    const tools = await refreshTools(client);
    session.client = client; session.transport = transport; session.tools = tools; session.live = true;
  } catch {
    await client.close().catch(() => {});
    throw new Error(safeError);
  }
}
function validate(session: Session, name: unknown, args: unknown) {
  const tool = session.tools.find(t => t.name === name);
  if (!tool || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Choose a known tool and provide an argument object.');
  const check = ajv.compile(tool.inputSchema);
  if (!check(args)) throw new Error(`Invalid inputs: ${ajv.errorsText(check.errors)}`);
  return { tool, args: args as Record<string, unknown> };
}
async function exclusive<T>(session: Session, action: () => Promise<T>): Promise<T> {
  if (session.busy) throw new Error('A request is already running in this browser. Wait for it to finish.');
  session.busy = true;
  try { return await action(); } finally { session.busy = false; }
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  // Loopback-only host and origin checks prevent a website from using the local credential proxy.
  if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) return send(res, 403, { error: 'Invalid host.' });
  const url = new URL(req.url || '/', origin);
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });
      const files: Record<string, [string, string]> = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
        '/linai': ['linai.html', 'text/html'], '/linai/': ['linai.html', 'text/html'], '/linai.js': ['linai.js', 'text/javascript'], '/linai.css': ['linai.css', 'text/css'],
        '/demo': ['demo.html', 'text/html'], '/demo/': ['demo.html', 'text/html'], '/demo.css': ['demo.css', 'text/css'], '/demo.js': ['demo.js', 'text/javascript'], '/alex-bot.png': ['alex-bot.png', 'image/png'], '/bea-bot.png': ['bea-bot.png', 'image/png'], '/chris-bot.png': ['chris-bot.png', 'image/png'] };
      const file = files[url.pathname];
      if (!file) return send(res, 404, { error: 'Not found.' });
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-store' });
      res.end(readFileSync(resolve(root, 'web', file[0]))); return;
    }
    if (req.method === 'GET' && url.pathname === '/api/linai') return send(res, 200, buildLinaiDemo());
    if (req.method === 'GET' && url.pathname === '/api/demo') return send(res, 200, buildChatDemo());
    const session = browserSession(req, res);
    if (req.method === 'GET' && url.pathname === '/api/state') {
      return send(res, 200, { csrf, tools: session.tools, live: session.live, models: MODELS,
        aiConfigured: !!gateway, ledger: ledger.summary() });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });
    const requestOrigin = req.headers.origin;
    const token = req.headers['x-explorer-token'];
    if (![origin, `http://localhost:${port}`].includes(requestOrigin || '') || typeof token !== 'string' || token.length !== csrf.length || !timingSafeEqual(Buffer.from(token), Buffer.from(csrf))) {
      return send(res, 403, { error: 'Reload the explorer before making requests.' });
    }
    const data = await body(req);
    if (url.pathname === '/api/settings') {
      if (aiBusy) throw new Error('Wait for the AI request to finish before changing prices.');
      ledger.settings(data); return send(res, 200, ledger.summary());
    }
    if (url.pathname === '/api/connect') {
      return send(res, 200, await exclusive(session, async () => {
        await connect(session, true);
        return { tools: session.tools, live: true, instructions: session.client!.getInstructions() || '', server: session.client!.getServerVersion() };
      }));
    }
    if (url.pathname === '/api/reset') {
      return send(res, 200, await exclusive(session, async () => {
        await session.client?.close().catch(() => {});
        session.client = undefined; session.transport = undefined; session.live = false; session.tools = snapshot; session.gate = new ConfirmationGate();
        return { ok: true };
      }));
    }
    if (url.pathname === '/api/prepare') {
      if (session.busy) throw new Error('Wait for the current tool call.');
      const { tool, args } = validate(session, data.name, data.arguments);
      return send(res, 200, session.gate.prepare(tool.name, args));
    }
    if (url.pathname === '/api/call') {
      return send(res, 200, await exclusive(session, async () => {
        await connect(session);
        const { tool, args } = validate(session, data.name, data.arguments);
        session.gate.checkPrerequisites(tool.name, args);
        if (tool.name === 'ConfirmBooking' || (tool.name === 'CancelBooking' && args.confirmed === true)) session.gate.consume(data.approval, tool.name, args);
        session.gate.beforeAttempt(tool.name, args);
        const started = Date.now();
        let result;
        try { result = await session.client!.callTool({ name: tool.name, arguments: args }, undefined, { timeout: 60_000 }); }
        catch { throw new Error(safeError); }
        if (!result.isError) session.gate.remember(tool.name, args, result);
        return { result, elapsed: Date.now() - started, name: tool.name };
      }));
    }
    if (url.pathname === '/api/models') {
      if (!gateway) throw new Error('Run ./setup.sh to add the LLM gateway key.');
      try {
        const models = await gateway.models.list();
        return send(res, 200, { models: models.data.map(m => m.id) });
      } catch { throw new Error('Model discovery is unavailable. You can still use the four supplied model names.'); }
    }
    if (url.pathname === '/api/chat') {
      if (!gateway) throw new Error('Run ./setup.sh to add the LLM gateway key.');
      if (!MODELS.includes(data.model) || typeof data.prompt !== 'string' || !data.prompt.trim() || data.prompt.length > 24_000 || !Number.isInteger(data.maxTokens) || data.maxTokens < 32 || data.maxTokens > 4096) throw new Error('Choose a supported model, enter up to 24,000 prompt characters and choose 32–4096 output tokens.');
      if (aiBusy) throw new Error('An AI request is already running.');
      if (ledger.summary().spent >= ledger.data.budget) throw new Error('Tracked spending has reached your budget. Update the budget settings before running more AI requests.');
      aiBusy = true;
      const started = Date.now();
      try {
        let completion;
        try {
          completion = await gateway.chat.completions.create({ model: data.model,
            messages: [{ role: 'user', content: data.prompt }], max_tokens: data.maxTokens });
        } catch {
          ledger.record(data.model, null, null, 'uncertain');
          throw new Error('Gateway request failed. It may have reached the provider; usage is unknown. Check credentials, model access or connectivity. No retry was made.');
        }
        const input = completion.usage?.prompt_tokens ?? null;
        const output = completion.usage?.completion_tokens ?? null;
        ledger.record(data.model, input, output, 'success');
        return send(res, 200, { text: completion.choices[0]?.message.content || '(No text returned.)',
          usage: completion.usage || null, finishReason: completion.choices[0]?.finish_reason,
          elapsed: Date.now() - started, ledger: ledger.summary() });
      } finally { aiBusy = false; }
    }
    send(res, 404, { error: 'Unknown endpoint.' });
  } catch (error) {
    // SDK errors can contain request headers. Only our own messages are exposed.
    const message = error instanceof Error && error.constructor === Error ? error.message : 'Invalid request or local storage error.';
    send(res, 400, { error: message });
  }
});

const cleanup = setInterval(() => {
  for (const [id, session] of sessions) if (!session.busy && Date.now() - session.seen > 60 * 60_000) {
    void session.client?.close().catch(() => {}); sessions.delete(id);
  }
}, 60_000).unref();
server.on('error', () => { console.error(`Cannot listen on port ${port}. Another explorer may already be running.`); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => {
  const entry = process.argv.includes('--demo') ? `${origin}/demo` : origin;
  console.log(`\nSIXT Explorer → ${entry}\nPress Ctrl+C to stop. No tool or AI calls run automatically.\n`);
  if (process.env.OPEN_BROWSER === '1') {
    const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
    spawn(command, [entry], { stdio: 'ignore' }).on('error', () => console.log(`Open ${entry} in your browser.`));
  }
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  clearInterval(cleanup); server.close();
  void Promise.all([...sessions.values()].map(s => s.client?.close().catch(() => {}))).finally(() => process.exit(0));
});
