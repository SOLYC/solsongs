// Goi thang API OpenAI (viet loi, soat anh, tro ly). Do moc loi khong con dung OpenAI, xem lyricSync.ts.
import {LlmError, type LlmUsage} from './runninghub';

/**
 * Goi LLM thang OpenAI. Chi goi qua llm.ts. `maxTokens` gom ca phan suy nghi; Sol khong nhan effort 'none'.
 */
export async function chatOpenAI(
  apiKey: string,
  o: {model: string; system: string; user: string; effort: string; fast?: boolean; maxTokens: number; imageUrl?: string; format?: object; signal?: AbortSignal},
): Promise<{text: string; usage: LlmUsage}> {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: o.signal,
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`},
    body: JSON.stringify({
      model: o.model,
      max_completion_tokens: o.maxTokens,
      reasoning_effort: o.effort,
      ...(o.fast && {service_tier: 'priority'}),
      ...(o.format && {response_format: o.format}),
      messages: [
        {role: 'system', content: o.system},
        {role: 'user', content: o.imageUrl ? [{type: 'text', text: o.user}, {type: 'image_url', image_url: {url: o.imageUrl}}] : o.user},
      ],
    }),
  });
  const data: any = await r.json().catch(e => {
    if (r.ok) throw new LlmError(`OpenAI đứt giữa chừng: ${e instanceof Error ? e.message : e}`, 0);
    return {};
  });
  // Kem ma loi: cau chu cua OpenAI hay doi, ma `insufficient_quota` thi khong
  if (!r.ok) throw new LlmError(`OpenAI ${r.status}${data.error?.type ? ` [${data.error.type}]` : ''}: ${data.error?.message ?? 'không rõ'}`, r.status);
  const c = data.choices?.[0];
  const text = String(c?.message?.content ?? '').trim();
  if (!text) throw new Error(c?.finish_reason === 'length' ? 'AI hết token trước khi trả lời' : 'AI không trả lời');
  return {text, usage: {input: Number(data.usage?.prompt_tokens) || 0, output: Number(data.usage?.completion_tokens) || 0, cached: Number(data.usage?.prompt_tokens_details?.cached_tokens) || 0}};
}
