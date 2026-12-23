// ID-EBP Research Assistant Edge Function. Deploy with verify_jwt off: requests are
// authenticated by the website Worker's proxy secret (or, for job continuation, by
// the internal token), checked in backend/assistant-service.mjs.
import Anthropic from 'npm:@anthropic-ai/sdk@1.20.0';
import postgres from 'https://deno.land/x/postgresjs@v3.4.5/mod.js';
import {createDb} from '../../../backend/assistant-db.mjs';
import {createAssistant, StageError} from '../../../backend/assistant-service.mjs';

declare const EdgeRuntime: {waitUntil(promise: Promise<unknown>): void};

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, {max: 4, prepare: false, idle_timeout: 20});
const db = createDb(sql);
let client: Anthropic | null = null;

// Server-side refusal fallback is available on the current Opus, Sonnet and Fable models.
const FALLBACK_MODELS = /^claude-(opus-5-6|opus-5-5|opus-5|sonnet-5-6|sonnet-5-5|fable-5)/;

async function callModel({model, effort, system, content, schema, maxTokens}: {model: string; effort: string; system: string; content: unknown; schema: unknown; maxTokens: number}) {
  if (!client) {
    const apiKey = await db.anthropicKey();
    if (!apiKey) throw new StageError('Anthropic key missing', {retryable: false, userMessage: 'The research assistant is not configured. Please try again later.'});
    client = new Anthropic({apiKey, maxRetries: 2, timeout: 330_000});
  }
  const params: Record<string, unknown> = {
    model, max_tokens: maxTokens,
    thinking: {type: 'adaptive'},
    output_config: {effort, format: {type: 'json_schema', schema}},
    system: [{type: 'text', text: system, cache_control: {type: 'ephemeral'}}],
    messages: [{role: 'user', content}]
  };
  if (FALLBACK_MODELS.test(model)) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
  let message;
  try {
    // deno-lint-ignore no-explicit-any
    message = await (client.beta.messages as any).stream(params).finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError || error instanceof Anthropic.APIConnectionError) throw new StageError(String(error.message), {retryable: true});
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new StageError('Anthropic authentication failed', {retryable: false, userMessage: 'The research assistant is not available at the moment. Please try again later.'});
    if (error instanceof Anthropic.BadRequestError && /usage limit|credit balance/i.test(String(error.message))) throw new StageError(String(error.message), {retryable: false, userMessage: 'The research assistant has reached its usage limit. Please try again later.'});
    if (error instanceof Anthropic.APIError) throw new StageError(String(error.message), {retryable: (error.status ?? 500) >= 500});
    throw new StageError(String((error as Error)?.message || error), {retryable: true});
  }
  if (message.stop_reason === 'refusal') throw new StageError('Model declined', {retryable: false, userMessage: 'The research assistant could not answer this question. Please rephrase it as a policing or community safety problem.'});
  if (message.stop_reason === 'max_tokens') throw new StageError('Output limit reached', {retryable: true});
  // Opus 5.6 reports a reply that could not be fitted to the JSON schema with its own stop reason.
  if (message.stop_reason === 'schema_enforcement_failed') throw new StageError('Schema enforcement failed', {retryable: true});
  const text = message.content.filter((b: {type: string}) => b.type === 'text').map((b: {text: string}) => b.text).join('');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new StageError('Invalid JSON from model', {retryable: true}); }
  return {json: parsed, usage: message.usage, model: message.model};
}

const assistant = createAssistant({
  db, callModel,
  waitUntil: (promise: Promise<unknown>) => EdgeRuntime.waitUntil(promise),
  continueUrl: `${Deno.env.get('SUPABASE_URL')}/functions/v1/research-assistant/internal/continue`,
  log: (...args: unknown[]) => console.log(JSON.stringify(args)),
  // SHA-256 of the Worker's ASSISTANT_PROXY_SECRET, used when assistant.settings.proxy_key_hash
  // is empty. A fingerprint of a random 256-bit secret, so it is safe to keep in the code.
  proxyKeyHash: Deno.env.get('ASSISTANT_PROXY_KEY_HASH') || '9bfe4329f2a4a68ee584276d3248205fb22d0b83ce92cd10c619f844693a5981'
});

Deno.serve(request => assistant.handle(request, {clientIp: request.headers.get('X-IDEBP-Client-IP') || 'unknown', memberId: request.headers.get('X-IDEBP-Member') || ''}).catch(error => {
  console.log(JSON.stringify(['handler_failed', String(error?.message || error)]));
  return new Response(JSON.stringify({error: {code: 'unavailable', message: 'The research assistant is temporarily unavailable.'}}), {status: 503, headers: {'Content-Type': 'application/json'}});
}));
