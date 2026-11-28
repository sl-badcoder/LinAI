import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { emitKeypressEvents } from 'node:readline';
import { stdin, stdout } from 'node:process';
import { parse } from 'dotenv';

async function secret(prompt: string): Promise<string> {
  if (!stdin.isTTY) throw new Error('Run setup in an interactive terminal so the key can be hidden.');
  stdout.write(prompt);
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const done = () => { stdin.off('keypress', handler); stdin.setRawMode(false); stdin.pause(); stdout.write('\n'); };
    const handler = (text: string, key: { name?: string; ctrl?: boolean }) => {
      if (key.ctrl && key.name === 'c') { done(); reject(new Error('Setup cancelled.')); }
      else if (key.name === 'return' || key.name === 'enter') { done(); resolve(value.trim()); }
      else if (key.name === 'backspace') value = value.slice(0, -1);
      else if (text && !key.ctrl && !/[\x00-\x1f\x7f]/.test(text)) value += text;
    };
    stdin.on('keypress', handler);
  });
}

console.log('\nSIXT Explorer · first-time setup\nKeys are stored only in the git-ignored .env file. Input is hidden.');
const previous = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const config = parse(previous);
try {
  const gateway = await secret(`LLM gateway API key${config.LLM_GW_API_KEY ? ' (Enter keeps existing)' : ' (Enter skips AI for now)'}: `);
  const mcp = await secret(`Optional MCP bearer key${config.MCP_API_KEY ? ' (Enter keeps existing)' : ' (Enter skips)'}: `);
  const rl = createInterface({ input: stdin, output: stdout });
  const url = (await rl.question(`MCP URL [${config.MCP_URL || 'https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp'}]: `)).trim();
  rl.close();
  const updates: Record<string, string> = {
    MCP_URL: url || config.MCP_URL || 'https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp',
    LLM_BASE_URL: config.LLM_BASE_URL || 'https://llm.orange.sixt.com/v1',
    LLM_MODEL: config.LLM_MODEL || 'claude-haiku-5.5',
    LLM_GW_API_KEY: gateway || config.LLM_GW_API_KEY || '',
    MCP_API_KEY: mcp || config.MCP_API_KEY || '',
  };
  if (!/^https?:\/\//.test(updates.MCP_URL)) throw new Error('MCP URL must start with http:// or https://.');
  // Keep unrelated settings and comments. Keys with newlines/quotes are rejected rather than misencoded.
  let output = previous;
  for (const [key, value] of Object.entries(updates)) {
    if (/[\r\n"\\]/.test(value)) throw new Error(`${key} contains unsupported characters; .env was not changed.`);
    const line = `${key}="${value}"`;
    const pattern = new RegExp(`^(?:export\\s+)?${key}\\s*=.*$`, 'gm');
    output = pattern.test(output) ? output.replace(pattern, () => line) : `${output.trimEnd()}\n${line}\n`;
  }
  writeFileSync('.env', output.trimStart(), { mode: 0o600 });
  chmodSync('.env', 0o600);
  console.log('\nSaved .env. Run ./script.sh to open the explorer.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Setup failed.');
  process.exitCode = 1;
}
