/**
 * One Sarvam chat completion, to check the API key works.
 *
 *   node --env-file=.env --import tsx scripts/sarvam-hello.ts
 */
import { SarvamAIClient } from 'sarvamai';

const apiSubscriptionKey = process.env.SARVAM_API_KEY;
if (!apiSubscriptionKey) throw new Error('SARVAM_API_KEY is not set');

const client = new SarvamAIClient({ apiSubscriptionKey });
const response = await client.chat.completionsV2({
  model: 'sarvam-105b',
  messages: [{ role: 'user', content: 'Say hello in one short sentence.' }],
  max_tokens: 200,
});

console.log(response.choices[0]?.message.content);
