// A small client for Meta's Graph API, used by the lead-ads integration
// (server/metaLeads.js, server/routes/meta.js) and, from phase 2, WhatsApp.
//
// Every network call goes through one swappable fetch function so tests can
// answer with sample Meta payloads and never reach graph.facebook.com.
// Outside production, META_GRAPH_BASE_URL can point the client at a local
// fake Graph server (the Playwright spec does this); production always talks
// to Meta, so a stray setting can't send agents' tokens anywhere else.

import { createHmac } from 'crypto';

export const META_GRAPH_VERSION = process.env.META_GRAPH_VERSION || 'v25.0';
// Not a secret: the App ID appears in every login link Meta shows.
export const META_APP_ID = process.env.META_APP_ID || '1887301369379714';

let graphFetch = (...args) => fetch(...args);

// Tests: setGraphFetch(fakeFetch) returns a function that restores the real one.
export function setGraphFetch(fn) {
  const previous = graphFetch;
  graphFetch = fn;
  return () => { graphFetch = previous; };
}

export function graphBaseUrl() {
  if (process.env.NODE_ENV !== 'production' && process.env.META_GRAPH_BASE_URL) {
    return process.env.META_GRAPH_BASE_URL.replace(/\/+$/, '');
  }
  return 'https://graph.facebook.com';
}

export class GraphError extends Error {
  constructor(message, { status, code, subcode } = {}) {
    super(message);
    this.name = 'GraphError';
    this.status = status;
    this.code = code;
    this.subcode = subcode;
  }
}

// appsecret_proof ties each call to OMARI's app, so a token copied out of
// OMARI is useless to anyone without the app secret too. Meta recommends it
// for server-side calls; with no secret set the proof is simply left off.
function appSecretProof(token) {
  const secret = process.env.META_APP_SECRET;
  return secret && token ? createHmac('sha256', secret).update(token).digest('hex') : null;
}

export async function graphRequest(method, path, { token, query = {}, body = null } = {}) {
  const url = new URL(`${graphBaseUrl()}/${META_GRAPH_VERSION}/${String(path).replace(/^\/+/, '')}`);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  if (token) {
    url.searchParams.set('access_token', token);
    const proof = appSecretProof(token);
    if (proof) url.searchParams.set('appsecret_proof', proof);
  }
  const init = { method, headers: {} };
  if (body) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await graphFetch(url.toString(), init);
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok || data?.error) {
    const e = data?.error || {};
    throw new GraphError(e.message || `Graph API ${method} ${path} failed (${res.status})`, {
      status: res.status, code: e.code, subcode: e.error_subcode,
    });
  }
  return data;
}

export const graphGet = (path, opts) => graphRequest('GET', path, opts);
export const graphPost = (path, opts) => graphRequest('POST', path, opts);
export const graphDelete = (path, opts) => graphRequest('DELETE', path, opts);

// One lead-form submission. platform is 'fb' or 'ig' (Instagram lead forms
// arrive through the Facebook Page they're connected to).
export const LEAD_FIELDS = 'id,created_time,ad_id,ad_name,adset_id,campaign_id,campaign_name,form_id,platform,is_organic,field_data';

export function fetchLead(leadgenId, pageToken) {
  return graphGet(String(leadgenId), { token: pageToken, query: { fields: LEAD_FIELDS } });
}
