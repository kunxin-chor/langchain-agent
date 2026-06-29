/**
 * Example 11: Chat REST API with Per-Session Memory (Redis-backed)
 *
 * Exposes the conversation-memory chatbot (example 6) as an HTTP API.
 * Each client passes a `sessionId`; conversation history is persisted
 * in Redis via RedisChatMessageHistory, so it survives server restarts.
 *
 * Prerequisites:
 *   npm install express @langchain/redis redis
 *   # And a running Redis server, e.g.:
 *   #   docker run -d --name redis -p 6379:6379 redis:7
 *
 * Env:
 *   REDIS_URL=redis://localhost:6379   (default)
 *
 * Run: node 11-chat-rest-api.js
 *
 * Try it (in another terminal):
 *   # Start a conversation
 *   curl -X POST http://localhost:3000/chat \
 *     -H 'Content-Type: application/json' \
 *     -d '{"sessionId":"alice","message":"My name is Alice and I love hiking."}'
 *
 *   # Follow up — the bot should remember
 *   curl -X POST http://localhost:3000/chat \
 *     -H 'Content-Type: application/json' \
 *     -d '{"sessionId":"alice","message":"What is my name?"}'
 *
 *   # Inspect history
 *   curl http://localhost:3000/history/alice
 *
 *   # Reset
 *   curl -X DELETE http://localhost:3000/history/alice
 */

require('dotenv').config();
const express = require('express');
const { createClient } = require('redis');
const { ChatGoogle } = require('@langchain/google/node');
const { RedisChatMessageHistory } = require('@langchain/redis');
const {
  SystemMessage,
  HumanMessage,
  AIMessage,
} = require('@langchain/core/messages');

if (!process.env.GOOGLE_API_KEY) {
  console.error('ERROR: GOOGLE_API_KEY is not set. Copy .env.example to .env and add your key.');
  process.exit(1);
}

const SYSTEM_PROMPT = 'You are a friendly assistant. Answer concisely.';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24h; remove if you want no expiry

const model = new ChatGoogle({ model: 'gemini-2.5-flash' });

// ── Shared Redis client (connected at startup) ──
const redisClient = createClient({ url: REDIS_URL });
redisClient.on('error', (err) => console.error('Redis error:', err));

// Build a RedisChatMessageHistory for a given session. Seeds the
// system prompt on first use.
async function getHistory(sessionId) {
  const history = new RedisChatMessageHistory({
    sessionId,
    client: redisClient,
    sessionTTL: SESSION_TTL_SECONDS,
  });
  const existing = await history.getMessages();
  if (existing.length === 0) {
    await history.addMessage(new SystemMessage(SYSTEM_PROMPT));
  }
  return history;
}

// ── Express app ──
const app = express();
app.use(express.json());

// Health check
app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    store: 'redis',
    redisUrl: REDIS_URL,
    endpoints: {
      'POST /chat': 'body: { sessionId, message }',
      'GET /history/:sessionId': 'view stored messages',
      'DELETE /history/:sessionId': 'clear a session',
    },
  });
});

// Send a message; receive the AI reply.
app.post('/chat', async (req, res) => {
  try {
    const { sessionId, message } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({ error: 'sessionId (string) is required' });
    }
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'message (string) is required' });
    }

    const history = await getHistory(sessionId);
    await history.addMessage(new HumanMessage(message));

    const response = await model.invoke(await history.getMessages());
    const reply = response.content;

    await history.addMessage(new AIMessage(reply));

    res.json({ sessionId, reply });
  } catch (err) {
    console.error('chat error:', err);
    res.status(500).json({ error: 'Chat failed', detail: err.message });
  }
});

// Inspect a session's history.
app.get('/history/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const history = new RedisChatMessageHistory({ sessionId, client: redisClient });
    const stored = await history.getMessages();
    if (stored.length === 0) {
      return res.status(404).json({ error: 'session not found' });
    }
    res.json({
      sessionId,
      messages: stored.map((m) => ({ role: m.getType(), content: m.content })),
    });
  } catch (err) {
    console.error('history error:', err);
    res.status(500).json({ error: 'Failed to load history', detail: err.message });
  }
});

// Clear a session.
app.delete('/history/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const history = new RedisChatMessageHistory({ sessionId, client: redisClient });
    await history.clear();
    res.json({ sessionId, cleared: true });
  } catch (err) {
    console.error('clear error:', err);
    res.status(500).json({ error: 'Failed to clear session', detail: err.message });
  }
});

// Generic error handler
app.use((err, req, res, _next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 3000;

(async () => {
  try {
    await redisClient.connect();
    console.log(`Connected to Redis at ${REDIS_URL}`);
  } catch (err) {
    console.error('Failed to connect to Redis:', err.message);
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log('============================================');
    console.log('  Example 11: Chat REST API (Redis-backed memory)');
    console.log('============================================\n');
    console.log(`Listening on http://localhost:${PORT}`);
    console.log('\nTry:');
    console.log(`  curl -X POST http://localhost:${PORT}/chat \\`);
    console.log(`    -H 'Content-Type: application/json' \\`);
    console.log(`    -d '{"sessionId":"alice","message":"My name is Alice."}'`);
  });
})();

// Graceful shutdown
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    console.log(`\n${sig} received, closing Redis connection...`);
    try { await redisClient.quit(); } catch {}
    process.exit(0);
  });
}
