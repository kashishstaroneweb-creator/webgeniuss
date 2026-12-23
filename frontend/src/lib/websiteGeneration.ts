const STREAM_API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export function drainSseBlocks(buffer: string): { rest: string; events: { event?: string; data: string }[] } {
  const events: { event?: string; data: string }[] = [];
  const parts = buffer.split('\n\n');
  const rest = parts.pop() ?? '';
  for (const block of parts) {
    let ev: string | undefined;
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) ev = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length) events.push({ event: ev, data: dataLines.join('\n') });
  }
  return { rest, events };
}

export function formatGenerationErrorMessage(rawMessage: string): string {
  const raw = (rawMessage || '').trim();
  if (!raw) return 'Failed to generate website';

  try {
    const parsed = JSON.parse(raw) as { error?: { type?: string; message?: string }; message?: string };
    const providerType = parsed.error?.type || '';
    const providerMessage = parsed.error?.message || parsed.message || raw;
    if (/forbidden_error/i.test(providerType)) {
      return `v0 refused this generation request (403 Forbidden${providerMessage ? `: ${providerMessage}` : ''}). Check the backend V0_API_KEY, v0 Platform API access, account plan/credits, and any V0_PLATFORM_MODEL_ID setting.`;
    }
    return providerMessage;
  } catch {
    return raw;
  }
}

/** Shared by the dashboard and admin template drafts. */
export async function generateWebsiteStream<T>(payload: Record<string, unknown>): Promise<T> {
  const token = localStorage.getItem('token');
  if (!token) throw new Error('Your session has expired. Sign in again to continue.');
  const streamRes = await fetch(`${STREAM_API_BASE}/website/generate-stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!streamRes.ok) {
    const errBody = await streamRes.json().catch(() => ({} as { message?: string; providerError?: string }));
    const err = new Error(
      formatGenerationErrorMessage(errBody.message || `Generation failed (${streamRes.status})`)
    );
    (err as any).status = streamRes.status;
    (err as any).errorData = errBody;
    throw err;
  }

  const reader = streamRes.body?.getReader();
  if (!reader) {
    throw new Error('No response body from generate-stream');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let saved: T | null = null;
  let streamError: string | null = null;
  let finalizeHint: string | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    const { rest, events } = drainSseBlocks(buffer);
    buffer = rest;
    for (const e of events) {
      if (e.event === 'website-saved') {
        try {
          saved = JSON.parse(e.data) as T;
        } catch {
          streamError = 'Invalid website-saved payload';
        }
      } else if (e.event === 'website-error') {
        try {
          const j = JSON.parse(e.data) as { message?: string };
          streamError = formatGenerationErrorMessage(j.message || 'website-error');
        } catch {
          streamError = 'website-error';
        }
      } else if (e.event === 'finalize-required') {
        try {
          const j = JSON.parse(e.data) as { message?: string };
          finalizeHint = j.message || null;
        } catch {
          finalizeHint = 'finalize-required';
        }
      }
    }
    if (done) break;
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!saved) {
    throw new Error(
      finalizeHint ||
        'Stream ended without a saved website. If the v0 UI showed a chat id, call POST /website/finalize-v0-chat with that id.',
    );
  }

  return saved;
}
