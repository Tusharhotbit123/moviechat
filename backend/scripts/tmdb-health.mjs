import 'dotenv/config';
import { lookup } from 'node:dns/promises';
import https from 'node:https';

const host = 'api.themoviedb.org';
const baseUrl = process.env.TMDB_BASE_URL || `https://${host}/3`;
const endpoint = new URL('/3/configuration', baseUrl);
const token = process.env.TMDB_API_TOKEN || '';
const nonBlocking = process.argv.includes('--non-blocking');
const timeoutMs = 10_000;

const fail = (category, message, suggestion) => {
  process.stderr.write(
    `[TMDB] FAIL ${category}: ${message}\n[TMDB] Action: ${suggestion}\n`,
  );
  process.exitCode = nonBlocking ? 0 : 1;
};

const classifyNetworkError = (error, stage) => {
  const code = typeof error === 'object' && error && 'code' in error
    ? String(error.code)
    : '';
  const message = error instanceof Error ? error.message : String(error);
  if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL'].includes(code))
    return [
      'DNS_RESOLUTION',
      `${host} could not be resolved (${code || message}).`,
      'Check DNS configuration. Prefer Cloudflare 1.1.1.1/1.0.0.1 or Google 8.8.8.8/8.8.4.4.',
    ];
  if (code.includes('CERT') || code.includes('TLS') || stage === 'tls')
    return [
      'TLS_FAILURE',
      `TLS negotiation failed (${code || message}).`,
      'Check system time, CA certificates, HTTPS inspection, VPN, and firewall settings.',
    ];

  return [
    'TCP_TIMEOUT',
    `${host}:443 could not be reached (${code || message}).`,
    'Verify the resolved IPs, firewall/VPN rules, and DNS. ISP/router DNS interception commonly causes this symptom.',
  ];
};

const requestConfiguration = () => new Promise((resolve, reject) => {
  let stage = 'tcp';
  const request = https.get({
    hostname: endpoint.hostname,
    port: 443,
    path: `${endpoint.pathname}${endpoint.search}`,
    headers: {
      Authorization: `Bearer ${token}`,
      accept: 'application/json',
    },
    timeout: timeoutMs,
  }, (response) => {
    stage = 'http';
    let body = '';
    response.setEncoding('utf8');
    response.on('data', (chunk) => { body += chunk; });
    response.on('end', () => resolve({
      status: response.statusCode ?? 0,
      body,
    }));
  });
  request.on('socket', (socket) => {
    socket.on('secureConnect', () => { stage = 'http'; });
    socket.on('error', (error) => reject({ error, stage }));
  });
  request.on('timeout', () => request.destroy(
    Object.assign(new Error(`connection timed out after ${timeoutMs}ms`), {
      code: 'ETIMEDOUT',
    }),
  ));
  request.on('error', (error) => reject({ error, stage }));
});

try {
  const addresses = await lookup(host, { all: true, verbatim: true });
  const ips = [...new Set(addresses.map(({ address }) => address))];
  process.stdout.write(`[TMDB] DNS ${host} -> ${ips.join(', ')}\n`);
  if (!ips.length) throw Object.assign(new Error('DNS returned no addresses'), {
    code: 'ENOTFOUND',
  });
} catch (error) {
  const [category, message, suggestion] = classifyNetworkError(error, 'dns');
  fail(category, message, suggestion);
  process.exit();
}

if (!token) {
  fail(
    'AUTHENTICATION',
    'TMDB_API_TOKEN is not configured.',
    'Add a valid TMDB v4 API read-access token to backend/.env.',
  );
  process.exit();
}

try {
  const { status, body } = await requestConfiguration();
  let payload = {};
  try {
    payload = JSON.parse(body);
  } catch {
    payload = {};
  }

  if (status === 401 || status === 403) {
    fail(
      'AUTHENTICATION',
      `TMDB rejected the configured token (HTTP ${status}).`,
      'Verify TMDB_API_TOKEN is the v4 API read-access token and has not been revoked.',
    );
  } else if (status < 200 || status >= 300) {
    fail(
      'HTTP_ERROR',
      `TMDB returned HTTP ${status}${payload.status_message ? `: ${payload.status_message}` : ''}.`,
      'Check TMDB service status, rate limits, and the configured TMDB_BASE_URL.',
    );
  } else {
    process.stdout.write(
      `[TMDB] PASS HTTPS and authentication succeeded (HTTP ${status}).\n`,
    );
  }
} catch (failure) {
  const wrapped = failure && typeof failure === 'object' ? failure : {};
  const [category, message, suggestion] = classifyNetworkError(
    wrapped.error ?? failure,
    wrapped.stage ?? 'tcp',
  );
  fail(category, message, suggestion);
}
