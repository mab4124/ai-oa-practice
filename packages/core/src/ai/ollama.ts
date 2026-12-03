import { OaPracticeError } from '../shared/errors';
import type { AiSettings } from '../shared/settings';

export interface OllamaModel {
  name: string;
  sizeBytes?: number;
  parameterSize?: string;
  family?: string;
  modifiedAt?: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  contextTokens: number;
  maxResponseTokens: number;
  stream: boolean;
  signal?: AbortSignal;
  /** Called with each piece of generated text when streaming. */
  onToken?: (text: string) => void;
}

export interface ChatResult {
  content: string;
  /** Wall time spent inside Ollama, when it reports it. */
  inferenceMs?: number;
  promptTokens?: number;
  responseTokens?: number;
  /** True when generation stopped at the response-length limit (num_predict). */
  truncated?: boolean;
}

export interface OllamaStatus {
  reachable: boolean;
  endpoint: string;
  version?: string;
  reason?: string;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Validate the configured endpoint. Candidate code is only ever sent to this URL, so by
 * default it must be a loopback address; anything else needs an explicit opt-in.
 */
export function resolveEndpoint(settings: Pick<AiSettings, 'endpoint' | 'allowNonLocalEndpoint'>): URL {
  let url: URL;
  try {
    url = new URL(settings.endpoint);
  } catch {
    throw new OaPracticeError('AI_UNAVAILABLE', `The Ollama endpoint "${settings.endpoint}" is not a valid URL.`, {
      hint: 'Use something like http://localhost:11434.',
    });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OaPracticeError('AI_UNAVAILABLE', `The Ollama endpoint must use http or https: ${settings.endpoint}`);
  }
  if (url.username || url.password) {
    throw new OaPracticeError('AI_UNAVAILABLE', 'The Ollama endpoint must not contain credentials.');
  }
  if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) && !settings.allowNonLocalEndpoint) {
    throw new OaPracticeError(
      'AI_ENDPOINT_NOT_LOCAL',
      `The Ollama endpoint ${url.origin} is not on this machine, so AI OA Practice will not send your code to it.`,
      { hint: 'Point the endpoint at http://localhost:11434, or enable "allow non-local endpoint" if you control that server.' },
    );
  }
  return url;
}

type FetchLike = typeof fetch;

/**
 * Minimal client for the local Ollama HTTP API: version, model listing and chat.
 * It never pulls, creates or deletes models.
 */
export class OllamaClient {
  private readonly base: URL;

  constructor(
    private readonly settings: Pick<AiSettings, 'endpoint' | 'allowNonLocalEndpoint' | 'requestTimeoutSeconds'>,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    this.base = resolveEndpoint(settings);
  }

  get endpoint(): string {
    return this.base.origin;
  }

  private url(pathname: string): string {
    return new URL(pathname, this.base).toString();
  }

  private async request(pathname: string, init: RequestInit, timeoutMs: number, outerSignal?: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    const onAbort = (): void => controller.abort(outerSignal?.reason);
    outerSignal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await this.fetchImpl(this.url(pathname), { ...init, signal: controller.signal });
    } catch (error) {
      if (outerSignal?.aborted) throw new OaPracticeError('AI_UNAVAILABLE', 'The request was cancelled.', { cause: error });
      const timedOut = controller.signal.aborted;
      throw new OaPracticeError(
        'AI_UNAVAILABLE',
        timedOut ? `Ollama at ${this.endpoint} did not respond within ${Math.round(timeoutMs / 1000)} s.` : `Could not reach Ollama at ${this.endpoint}.`,
        { hint: 'Start Ollama ("ollama serve" or the Ollama app) and check the endpoint setting.', cause: error },
      );
    } finally {
      clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onAbort);
    }
  }

  async status(): Promise<OllamaStatus> {
    try {
      const response = await this.request('/api/version', { method: 'GET' }, 4000);
      if (!response.ok) return { reachable: false, endpoint: this.endpoint, reason: `Ollama answered with HTTP ${response.status}.` };
      const body = (await response.json()) as { version?: string };
      return { reachable: true, endpoint: this.endpoint, version: body.version };
    } catch (error) {
      return { reachable: false, endpoint: this.endpoint, reason: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Models that are already installed locally. */
  async listModels(): Promise<OllamaModel[]> {
    const response = await this.request('/api/tags', { method: 'GET' }, 8000);
    if (!response.ok) {
      throw new OaPracticeError('AI_UNAVAILABLE', `Ollama could not list models (HTTP ${response.status}).`);
    }
    const body = (await response.json()) as {
      models?: { name?: string; size?: number; modified_at?: string; details?: { parameter_size?: string; family?: string } }[];
    };
    return (body.models ?? [])
      .filter((m): m is typeof m & { name: string } => typeof m.name === 'string')
      .map((m) => ({
        name: m.name,
        sizeBytes: m.size,
        parameterSize: m.details?.parameter_size,
        family: m.details?.family,
        modifiedAt: m.modified_at,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async chat(options: ChatOptions): Promise<ChatResult> {
    const body = JSON.stringify({
      model: options.model,
      messages: options.messages,
      stream: options.stream,
      options: {
        temperature: options.temperature,
        num_ctx: options.contextTokens,
        num_predict: options.maxResponseTokens,
      },
    });
    const response = await this.request(
      '/api/chat',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body },
      this.settings.requestTimeoutSeconds * 1000,
      options.signal,
    );
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      if (response.status === 404 || /not found/i.test(text)) {
        throw new OaPracticeError('AI_MODEL_MISSING', `The model "${options.model}" is not installed in Ollama.`, {
          hint: `Choose an installed model with "AI OA Practice: Select AI Model", or install one yourself with "ollama pull ${options.model}".`,
        });
      }
      throw new OaPracticeError('AI_UNAVAILABLE', `Ollama returned HTTP ${response.status}: ${text.slice(0, 300)}`);
    }

    if (!options.stream) {
      const data = (await response.json()) as OllamaChunk;
      return toResult(data.message?.content ?? '', data);
    }

    if (!response.body) throw new OaPracticeError('AI_UNAVAILABLE', 'Ollama returned an empty response stream.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let last: OllamaChunk = {};
    const handleLine = (line: string): void => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let chunk: OllamaChunk;
      try {
        chunk = JSON.parse(trimmed) as OllamaChunk;
      } catch {
        return;
      }
      if (chunk.error) throw new OaPracticeError('AI_UNAVAILABLE', `Ollama reported an error: ${chunk.error}`);
      const piece = chunk.message?.content ?? '';
      if (piece) {
        content += piece;
        options.onToken?.(piece);
      }
      if (chunk.done) last = chunk;
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline = buffer.indexOf('\n');
        while (newline !== -1) {
          handleLine(buffer.slice(0, newline));
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
      }
      handleLine(buffer);
    } catch (error) {
      if (error instanceof OaPracticeError) throw error;
      if (options.signal?.aborted) throw new OaPracticeError('AI_UNAVAILABLE', 'The request was cancelled.', { cause: error });
      throw new OaPracticeError('AI_UNAVAILABLE', 'The connection to Ollama was interrupted.', { cause: error });
    } finally {
      reader.cancel().catch(() => undefined);
    }
    return toResult(content, last);
  }
}

interface OllamaChunk {
  message?: { content?: string };
  done?: boolean;
  error?: string;
  total_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
  done_reason?: string;
}

function toResult(content: string, chunk: OllamaChunk): ChatResult {
  return {
    content,
    inferenceMs: typeof chunk.total_duration === 'number' ? Math.round(chunk.total_duration / 1e6) : undefined,
    promptTokens: chunk.prompt_eval_count,
    responseTokens: chunk.eval_count,
    truncated: chunk.done_reason === 'length',
  };
}
