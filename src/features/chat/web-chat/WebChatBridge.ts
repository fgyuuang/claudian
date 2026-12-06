import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { clearTimeout, setTimeout } from 'node:timers';

import { parseChatThread, WEB_PROVIDERS, type WebProvider } from './webProviders';

const HOST = '127.0.0.1';
const AUTO_DISCOVERY_PORT = 43187;
const BRIDGE_ORIGIN = 'chrome-extension://jhlaalealblicpchjfjbdpchjkaonflk';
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
  fresh: boolean;
  opening: boolean;
  onClaim(): void;
  finish(error?: Error, value?: WebReply): void;
}

interface WebReply { thread: string; messages: WebMessage[] }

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
  #lastBrowserContact = 0;
  connectionError = false;
  readonly #tabs = new Map<string, { time: number; title: string }>();
  readonly #listeners = new Set<() => void>();

  constructor(private readonly port = AUTO_DISCOVERY_PORT) {}

  conversations(): { url: string; title: string }[] {
    const now = Date.now();
    for (const [thread, seen] of this.#tabs) {
      if (now - seen.time > 25_000) this.#tabs.delete(thread);
    }
    return [...this.#tabs].map(([url, entry]) => ({ url, title: entry.title }));
  }

  availableThreads(): string[] {
    return this.conversations().map(entry => entry.url);
  }

  browserConnected(): boolean {
    return this.#lastBrowserContact > Date.now() - 80_000;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    const timer = setTimeout(function refresh() {
      listener();
      timer.refresh();
    }, 2_000);
    return () => {
      this.#listeners.delete(listener);
      clearTimeout(timer);
    };
  }

  async start(): Promise<number> {
    if (this.#closed) throw new Error('Web Chat is closed.');
    this.#opening ??= new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject);
      this.#server.listen(this.port, HOST, () => {
        this.#port = (this.#server.address() as AddressInfo).port;
        resolve();
      });
    }).catch((error: unknown) => {
      this.connectionError = true;
      for (const notify of this.#listeners) notify();
      throw error;
    });
    await this.#opening;
    return this.#port!;
  }

  async request(thread: string, command: WebCommand): Promise<WebMessage[]> {
    if (parseChatThread(thread) !== thread) throw new Error('Invalid conversation URL.');
    return (await this.#request(thread, command, false)).messages;
  }

  startConversation(provider: WebProvider, text: string): Promise<WebReply> {
    return this.#request(provider.home, { kind: 'send', text, tail: '' }, true);
  }

  async #request(thread: string, command: WebCommand, fresh: boolean): Promise<WebReply> {
    await this.start();
    if (this.#closed || this.#pending) throw new Error('Web Chat is unavailable or busy.');
    return new Promise((resolve, reject) => {
      const finish: Pending['finish'] = (error, value) => {
        clearTimeout(timer);
        this.#pending = null;
        if (error) reject(error);
        else if (value) resolve(value);
        else reject(new Error('The browser returned no conversation.'));
      };
      let timer = setTimeout(() => finish(new Error(fresh
        ? 'Edge did not report a ready new chat. Check the website and sign in if prompted.'
        : 'No connected Edge tab claimed this thread. Open it in Edge and check the connection.')),
      fresh ? 55_000 : 10_000);
      this.#pending = {
        id: randomBytes(12).toString('hex'), thread, command, fresh, claimed: false, opening: false,
        finish,
        onClaim: () => {
          clearTimeout(timer);
          timer = setTimeout(() => finish(new Error('The browser did not confirm the result. Check the original conversation before retrying.')),
            command.kind === 'read' ? 10_000 : 185_000);
        },
      };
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
    if (req.headers.host !== `${HOST}:${this.#port}` || origin !== BRIDGE_ORIGIN || this.#closed) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === 'POST' && req.url === '/discover' && req.headers['x-claudian-worker'] === '1'
      && req.headers['content-type'] === 'application/json') {
      req.resume();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify({ protocol: 1, token: this.#token }));
      return;
    }
    if (req.headers.authorization !== `Bearer ${this.#token}`) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'POST' || !['/heartbeat', '/disconnect', '/claim', '/result'].includes(req.url ?? '')
      || req.headers['content-type'] !== 'application/json') {
      res.writeHead(404).end();
      return;
    }
    if (req.url === '/disconnect' || req.url === '/heartbeat') {
      const previouslyConnected = this.browserConnected();
      if (req.url === '/disconnect') {
        this.#lastBrowserContact = 0;
        this.#tabs.clear();
      } else {
        this.#lastBrowserContact = Date.now();
      }
      req.resume();
      const pending = this.#pending;
      if (req.url === '/heartbeat' && req.headers['x-claudian-worker'] === '1' && pending?.fresh && !pending.opening) {
        pending.opening = true;
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          open: { id: pending.id, url: pending.thread },
        }));
      } else res.writeHead(204).end();
      if (previouslyConnected !== this.browserConnected()) {
        for (const notify of this.#listeners) notify();
      }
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
    const pending = this.#pending;
    if (req.url === '/claim' && typeof body?.thread === 'string' && parseChatThread(body.thread) === body.thread) {
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
      const previous = this.#tabs.get(body.thread);
      this.#tabs.set(body.thread, { time: Date.now(), title });
      if (!previous || previous.title !== title) for (const notify of this.#listeners) notify();
    }
    if (!body || !pending || pending.thread !== body.thread) {
      res.writeHead(204).end();
      return;
    }
    if (req.url === '/claim' && !pending.claimed && (!pending.fresh || (
      body.launch === pending.id && body.ready === true && WEB_PROVIDERS.some(provider => provider.home === body.thread)
    ))) {
      pending.claimed = true;
      pending.onClaim();
      res.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ id: pending.id, command: pending.command, fresh: pending.fresh }));
      return;
    }
    if (req.url === '/result' && pending.claimed && pending.id === body.id) {
      const messages = decodeMessages(body.messages);
      const thread = pending.fresh && typeof body.conversation === 'string'
        && parseChatThread(body.conversation) === body.conversation && new URL(body.conversation).origin === new URL(pending.thread).origin
        ? body.conversation : pending.fresh ? null : pending.thread;
      if (messages && thread) pending.finish(undefined, { thread, messages });
      else pending.finish(new Error(typeof body.error === 'string' ? body.error : 'Invalid transcript from Edge.'));
    } else if (req.url === '/result' && pending.fresh && !pending.claimed && pending.id === body.id && typeof body.error === 'string') {
      pending.finish(new Error(body.error));
    }
    res.writeHead(204).end();
  }
}
