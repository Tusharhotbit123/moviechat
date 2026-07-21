import Groq from 'groq-sdk';
import { env } from './env.js';

export const groq = env.GROQ_API_KEY
  ? new Groq({ apiKey: env.GROQ_API_KEY, baseURL: 'https://api.groq.com' })
  : null;
