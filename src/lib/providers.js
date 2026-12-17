// Metadata for the AI providers Pre-Txt can talk to.
// Free tiers, limits and model names change often: every model name is editable
// in the dashboard, and the defaults below are only starting points.

export const PROVIDERS = {
  ollama: {
    id: 'ollama',
    short: 'Ollama',
    label: 'Ollama (runs on this computer)',
    kind: 'openai',
    needsKey: false,
    local: true,
    defaultModel: 'llama3.2',
    defaultEndpoint: 'http://localhost:11434',
    help: 'Private and free. Install Ollama, run "ollama pull llama3.2", and start it with OLLAMA_ORIGINS="chrome-extension://*".',
    keyUrl: 'https://ollama.com/download',
  },
  gemini: {
    id: 'gemini',
    short: 'Gemini',
    label: 'Google Gemini (free tier)',
    kind: 'gemini',
    needsKey: true,
    defaultModel: 'gemini-2.5-flash',
    base: 'https://generativelanguage.googleapis.com/v1beta',
    help: 'Create a free key in Google AI Studio. On free tiers, Google may use your prompts to improve its products.',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  groq: {
    id: 'groq',
    short: 'Groq',
    label: 'Groq (free tier)',
    kind: 'openai',
    needsKey: true,
    defaultModel: 'llama-3.3-70b-versatile',
    defaultEndpoint: 'https://api.groq.com/openai',
    help: 'Create a free key in the Groq console.',
    keyUrl: 'https://console.groq.com/keys',
  },
  openrouter: {
    id: 'openrouter',
    short: 'OpenRouter',
    label: 'OpenRouter (free models)',
    kind: 'openai',
    needsKey: true,
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    defaultEndpoint: 'https://openrouter.ai/api',
    help: 'Create a key at OpenRouter and pick a model whose name ends in ":free". Free models are rate-limited.',
    keyUrl: 'https://openrouter.ai/keys',
  },
  custom: {
    id: 'custom',
    short: 'your custom AI',
    label: 'Custom (OpenAI-compatible endpoint)',
    kind: 'openai',
    needsKey: false,
    custom: true,
    defaultModel: '',
    defaultEndpoint: '',
    help: 'Any server that speaks the OpenAI chat-completions API, such as LM Studio or a self-hosted model.',
    keyUrl: '',
  },
};

export const PROVIDER_ORDER = ['ollama', 'gemini', 'groq', 'openrouter', 'custom'];

// "https://host", "https://host/v1" or a full ".../chat/completions" URL all work.
export function buildChatUrl(endpoint) {
  const raw = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    return '';
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return '';
  const e = `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(e)) return e;
  if (/\/v\d+$/.test(e)) return `${e}/chat/completions`;
  return `${e}/v1/chat/completions`;
}
