import type { ProviderUIOption } from '@/core/providers/types';

export const WEB_PROVIDERS = [
  { id: 'chatgpt.com', name: 'ChatGPT', home: 'https://chatgpt.com/', thread: /^\/c\/[\w-]+\/?$/ },
  { id: 'chat.deepseek.com', name: 'DeepSeek', home: 'https://chat.deepseek.com/', thread: /^\/a\/chat\/s\/[\w-]+\/?$/ },
  { id: 'gemini.google.com', name: 'Gemini', home: 'https://gemini.google.com/app', thread: /^\/app\/[\w-]+\/?$/ },
] as const;

export type WebProvider = typeof WEB_PROVIDERS[number];

export const WEB_MODELS: ProviderUIOption[] = WEB_PROVIDERS.map(provider => ({
  value: `web/${provider.id}`, label: provider.name, providerId: 'web-chat', providerLabel: 'Web chat',
  description: `web/${provider.id}`,
}));

export function getWebProvider(host: string): WebProvider | undefined {
  return WEB_PROVIDERS.find(provider => provider.id === host);
}

export function parseChatThread(value: string): string | null {
  try {
    const url = new URL(value);
    const provider = getWebProvider(url.hostname);
    return provider && url.origin === `https://${provider.id}` && !url.username && !url.password
      && provider.thread.test(url.pathname) ? `${url.origin}${url.pathname.replace(/\/$/, '')}` : null;
  } catch {
    return null;
  }
}
