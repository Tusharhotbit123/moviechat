process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/moviechat_test';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-at-least-32-characters';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-at-least-32-characters';
process.env.GROQ_API_KEY = 'test-groq-key';
process.env.GROQ_PLANNER_MODEL = 'llama-3.1-8b-instant';
process.env.GROQ_PLANNER_TIMEOUT_MS = '10000';
