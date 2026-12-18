import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createHttpServer} from '../src/http.mjs';

// A stand-in for the owner's real Gemini callback, which stays out of the repo as a SHA-256 pin.
const geminiCallback = 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-test0000000000000000';
const password = 'owner-secret-long-random-value';
const env = {BUSINESS_PUBLIC_URL: 'https://mcp.example', BUSINESS_OAUTH_SIGNING_KEY: Buffer.alloc(48, 11).toString('base64url'), BUSINESS_OAUTH_PASSWORD_SHA256: createHash('sha256').update(password).digest('hex'), BUSINESS_OAUTH_CLIENT_NAME: 'owner'};
const config = {branches: [{code: 'KK'}], clients: [{name: 'owner', branches: ['KK']}], urls: {}, bearers: {hrmsByBranch: {}}};
const verifier = 'g'.repeat(64);
const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
const options = {oauth: {geminiCallbackSha256: createHash('sha256').update(geminiCallback).digest('hex')}};

async function withServer(run, serverOptions = options) {
  const server = createHttpServer(config, env, serverOptions);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {await run(`http://127.0.0.1:${server.address().port}`);} finally {await new Promise(resolve => server.close(resolve));}
}
const register = (base, body) => fetch(`${base}/oauth/register`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
const rpcResult = text => JSON.parse(text.startsWith('event:') ? /^data: (.+)$/m.exec(text)[1] : text);
const decodeEntities = value => value.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>');

async function consentPage(base, client) {
  const query = new URLSearchParams({client_id: client.client_id, redirect_uri: geminiCallback, response_type: 'code', state: 'gemini-state', code_challenge: codeChallenge, code_challenge_method: 'S256', resource: env.BUSINESS_PUBLIC_URL, scope: 'business.read'});
  return fetch(`${base}/oauth/authorize?${query}`);
}

test('Gemini consent posts only to this origin, then hands the code back through an HTML hop', async () => {
  await withServer(async base => {
    const registered = await register(base, {client_name: 'Gemini', redirect_uris: [geminiCallback], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']});
    assert.equal(registered.status, 201);
    const client = await registered.json();

    const page = await consentPage(base, client);
    assert.equal(page.status, 200);
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /form-action 'self' /);
    assert.doesNotMatch(csp, /googleusercontent/, 'Google redirects onward; a 302 under form-action would be blocked');
    const html = await page.text();
    assert.match(html, /Gemini \(<strong>oauth-redirect\.googleusercontent\.com<\/strong>\) ขอสิทธิ์/);
    const tx = /name="tx" value="([^"]+)"/.exec(html)?.[1];

    const consent = await fetch(`${base}/oauth/authorize`, {method: 'POST', redirect: 'manual', body: new URLSearchParams({tx, password, consent: 'yes'})});
    assert.equal(consent.status, 200, 'no cross-origin redirect from the form submission');
    assert.equal(consent.headers.get('location'), null);
    assert.equal(consent.headers.get('referrer-policy'), 'no-referrer');
    assert.match(consent.headers.get('content-security-policy'), /default-src 'none'.*form-action 'none'/);
    const hop = await consent.text();
    const refresh = /<meta http-equiv="refresh" content="0;url=([^"]+)">/.exec(hop)?.[1];
    const link = /<a href="([^"]+)" rel="noreferrer">/.exec(hop)?.[1];
    assert.ok(refresh && link);
    assert.equal(refresh, link);
    const target = new URL(decodeEntities(refresh));
    assert.equal(`${target.origin}${target.pathname}`, geminiCallback);
    assert.equal(target.searchParams.get('state'), 'gemini-state');
    assert.equal(target.searchParams.get('iss'), env.BUSINESS_PUBLIC_URL);

    const exchange = await fetch(`${base}/oauth/token`, {method: 'POST', body: new URLSearchParams({grant_type: 'authorization_code', code: target.searchParams.get('code'), client_id: client.client_id, redirect_uri: geminiCallback, code_verifier: verifier, resource: env.BUSINESS_PUBLIC_URL})});
    assert.equal(exchange.status, 200);
    const tokens = await exchange.json();
    assert.equal(tokens.scope, 'business.read');

    const call = await fetch(`${base}/`, {method: 'POST', headers: {authorization: `Bearer ${tokens.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/list', params: {}})});
    assert.equal(call.status, 200);
    assert.equal(rpcResult(await call.text()).result.tools.length, 18);
  });
});

test('a wrong Gemini password still gets 401 and no code', async () => {
  await withServer(async base => {
    const client = await (await register(base, {redirect_uris: [geminiCallback]})).json();
    const tx = /name="tx" value="([^"]+)"/.exec(await (await consentPage(base, client)).text())?.[1];
    const consent = await fetch(`${base}/oauth/authorize`, {method: 'POST', redirect: 'manual', body: new URLSearchParams({tx, password: 'wrong', consent: 'yes'})});
    assert.equal(consent.status, 401);
    assert.doesNotMatch(await consent.text(), /code=/);
  });
});

test('without the pin the same callback is refused, and only the pinned URL is Gemini', async () => {
  await withServer(async base => {
    assert.equal((await register(base, {redirect_uris: [geminiCallback]})).status, 400);
  }, {});
  await withServer(async base => {
    for (const uri of [`${geminiCallback}/`, `${geminiCallback}x`, geminiCallback.replace('https:', 'http:'), `${geminiCallback}?a=1`]) {
      assert.equal((await register(base, {redirect_uris: [uri]})).status, 400, uri);
    }
  });
});

test('rejected registrations log a reason code but never the callback path', async () => {
  const lines = [];
  const original = console.warn;
  console.warn = line => lines.push(String(line));
  try {
    await withServer(async base => {
      assert.equal((await register(base, {redirect_uris: [geminiCallback, 'https://claude.ai/api/mcp/auth_callback']})).status, 400);
      assert.equal((await register(base, {redirect_uris: [geminiCallback], token_endpoint_auth_method: 'private_key_jwt'})).status, 400);
      assert.equal((await register(base, {redirect_uris: [geminiCallback], grant_types: ['authorization_code', 'client_credentials']})).status, 400);
      assert.equal((await register(base, {redirect_uris: ['https://evil.example/cb']})).status, 400);
    });
  } finally {console.warn = original;}
  const events = lines.filter(line => line.startsWith('{')).map(line => JSON.parse(line)).filter(event => event.event === 'oauth_registration_rejected');
  assert.deepEqual(events.map(event => event.reason), ['redirect_uri_count', 'auth_method', 'grant_types', 'redirect_uri_not_allowed']);
  assert.deepEqual(events[0].redirect_hosts, ['oauth-redirect.googleusercontent.com', 'claude.ai']);
  assert.equal(events[0].any_redirect_allowed, true);
  assert.deepEqual(events[2].grant_types, ['authorization_code', 'client_credentials']);
  for (const line of lines) assert.doesNotMatch(line, /user_bound_custom-mcp|\/cb/);
});
