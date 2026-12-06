import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { clearTimeout, setTimeout } from 'node:timers';

const HOST = '127.0.0.1';
const MAX_BODY = 4 * 1024 * 1024;

export interface WebMessage {
  id: string;
  role: 'user' | 'assistant';
  html: string;
}

export type WebCommand =
  | { kind: 'read' }
  | { kind: 'send'; text: string; tail: string }
  | { kind: 'edit'; text: string; target: string; tail: string };

interface Pending {
  id: string;
  thread: string;
  command: WebCommand;
  claimed: boolean;
  finish(error?: Error, value?: WebMessage[]): void;
}

export function parseChatThread(value: string): string | null {
  try {
    const url = new URL(value);
    return url.origin === 'https://chatgpt.com' && !url.username && !url.password
      && /^\/c\/[a-z0-9-]+\/?$/i.test(url.pathname)
      ? `${url.origin}${url.pathname.replace(/\/$/, '')}` : null;
  } catch {
    return null;
  }
}

function decodeMessages(value: unknown): WebMessage[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<string>();
  const messages: WebMessage[] = [];
  for (const entry of value as unknown[]) {
    const item = record(entry);
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id)
      || (item.role !== 'user' && item.role !== 'assistant') || typeof item.html !== 'string') return null;
    ids.add(item.id);
    messages.push({ id: item.id, role: item.role, html: item.html });
  }
  return messages;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null;
}

export class WebChatBridge {
  readonly #token = randomBytes(32).toString('hex');
  readonly #server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    void this.#handle(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) res.writeHead(400).end();
    });
  });
  #port: number | null = null;
  #pending: Pending | null = null;
  #opening: Promise<void> | null = null;
  #closed = false;
  readonly #tabs = new Map<string, number>();

  availableThreads(): string[] {
    const now = Date.now();
    for (const [thread, seen] of this.#tabs) {
      if (now - seen > 8000) this.#tabs.delete(thread);
    }
    return [...this.#tabs.keys()];
  }

  async pairingCode(): Promise<string> {
    if (this.#closed) throw new Error('Web Chat is closed.');
    this.#opening ??= new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(0, HOST, () => {
        this.#port = (this.#server.address() as AddressInfo).port;
        resolve();
      });
    });
    await this.#opening;
    return `${this.#port}:${this.#token}`;
  }

  async request(thread: string, command: WebCommand): Promise<WebMessage[]> {
    await this.pairingCode();
    if (this.#closed || !parseChatThread(thread) || this.#pending) throw new Error('Web Chat is unavailable or busy.');
    return new Promise((resolve, reject) => {
      const finish = (error?: Error, value?: WebMessage[]) => {
        clearTimeout(timer);
        this.#pending = null;
        if (error) reject(error);
        else resolve(value ?? []);
      };
      const timer = setTimeout(() => {
        const claimed = this.#pending?.claimed;
        finish(new Error(claimed
          ? 'The browser did not confirm the result. Check ChatGPT before retrying.'
          : 'No paired Edge tab claimed this thread. Open it in Edge and check the connection.'));
      }, command.kind === 'read' ? 10_000 : 185_000);
      this.#pending = { id: randomBytes(12).toString('hex'), thread, command, claimed: false, finish };
    });
  }

  close(): void {
    this.#closed = true;
    this.#pending?.finish(new Error('Web Chat closed. Check Edge for any submitted message.'));
    void this.#opening?.then(() => {
      this.#server.close();
      this.#server.closeAllConnections();
    }, () => undefined);
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const origin = req.headers.origin;
    if (req.headers.host !== `${HOST}:${this.#port}` || (origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(origin))
      || req.headers.authorization !== `Bearer ${this.#token}` || this.#closed) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'POST' || !['/claim', '/result'].includes(req.url ?? '')
      || req.headers['content-type'] !== 'application/json') {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      const part = Buffer.from(chunk);
      length += part.length;
      if (length > MAX_BODY) throw new Error('Request exceeds size limit.');
      chunks.push(part);
    }
    const body = record(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (req.url === '/claim' && typeof body?.thread === 'string' && parseChatThread(body.thread) === body.thread) {
      this.#tabs.set(body.thread, Date.now());
    }
    const pending = this.#pending;
    if (!body || !pending || pending.thread !== body.thread) {
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/claim' && !pending.claimed) {
      pending.claimed = true;
      res.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ id: pending.id, command: pending.command }));
      return;
    }
    if (req.url === '/result' && pending.claimed && pending.id === body.id) {
      const messages = decodeMessages(body.messages);
      if (messages) pending.finish(undefined, messages);
      else pending.finish(new Error(typeof body.error === 'string' ? body.error : 'Invalid transcript from Edge.'));
    }
    res.writeHead(204).end();
  }
}
