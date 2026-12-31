// Test only: stands between the app and OpenRouter and takes the main model
// down after its first few answers, in the ways OpenRouter reports it. The
// backup's requests pass through. Each line of the log is one request.
import http from 'node:http';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

const MAIN = process.env.PREVIEW_MODEL;
let healthy = Number(process.env.OUTAGE_AFTER ?? 4);
const modes = new Map(); // request body -> how it fails, the same on a retry
let next = 0;
const OUTAGE_MS = 7 * 60_000;
let downSince = 0;
const isDown = () => {
  if (healthy > 0) return false;
  downSince ||= Date.now();
  return Date.now() - downSince < OUTAGE_MS;
};

const say = (...words) => console.log(new Date().toISOString(), ...words);

http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    let body = {};
    try {
      body = JSON.parse(raw.toString());
    } catch {
      /* no body */
    }
    const kind = body.stream ? 'stream' : 'plain';
    if (body.model === MAIN && isDown()) {
      const key = createHash('sha1').update(raw).digest('hex');
      if (!modes.has(key)) modes.set(key, next++ % 2 ? 'inside a 200' : 'http 503');
      const mode = modes.get(key);
      say('DOWN', kind, body.model, mode);
      const error = {
        code: mode === 'http 503' ? 503 : 502,
        message: 'Provider returned error',
        metadata: { error_type: 'provider_unavailable' },
      };
      if (mode === 'http 503') {
        res.writeHead(503, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error }));
      }
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ id: 'gen-outage', error }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': OPENROUTER PROCESSING\n\n');
      const chunk = {
        id: 'gen-outage',
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: body.model,
        provider: 'Moonshot',
        error,
        choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }],
      };
      return res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
    }
    if (body.model === MAIN) healthy -= 1;
    try {
      const upstream = await fetch(`https://openrouter.ai${req.url}`, {
        method: req.method,
        headers: {
          authorization: req.headers.authorization ?? '',
          'content-type': 'application/json',
        },
        body: raw.length ? raw : undefined,
      });
      say('UP', kind, body.model, upstream.status);
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      });
      if (upstream.body) Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
      else res.end();
    } catch (error) {
      say('BROKEN', kind, body.model, error.message);
      res.destroy();
    }
  })
  .listen(4010, '127.0.0.1', () => say('listening, main model goes down after', healthy, 'answers'));
