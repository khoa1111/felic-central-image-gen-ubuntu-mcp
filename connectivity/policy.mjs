// Phase 5B.2A. These are metadata routes ONLY. Generation cannot be enabled by env.
export const METADATA_LIVE_RELEASED = false;
export const PAID_RELEASED = false;
export const MODE = 'connectivity-fixture';
export const CATALOG = Object.freeze({
  openai: Object.freeze({url:'https://api.openai.com/v1/models',models:Object.freeze(['gpt-image-2.6-sunburst','gpt-image-2.6-flare','gpt-image-2.5-sunburst','gpt-image-2.5-flare'])}),
  gemini: Object.freeze({url:'https://generativelanguage.googleapis.com/v1beta/models',models:Object.freeze(['gemini-nano-banana-3'])})
});
export const MAX_METADATA_BYTES = 1024 * 1024;
export const TIMEOUT_MS = 15000;
export const ERROR_CODES = Object.freeze(['not_authorized','scope_refused','provider_auth_failed','provider_throttled','provider_unavailable','redirect_refused','invalid_metadata','response_too_large','timeout','transport_failed','busy','rate_limited','offline_locked','not_found']);
export class ScopeError extends Error {
  constructor(code){super(ERROR_CODES.includes(code)?code:'scope_refused');this.code=this.message;}
}
export const fail = code => {throw new ScopeError(code);};
export function providerKnown(provider){return typeof provider==='string'&&Object.hasOwn(CATALOG,provider);}
export function assertEndpoint(provider,url,method){
  // Exact canonical equality rejects alternate hosts, query, fragments, encoded
  // paths, userinfo, ports, redirects, all write methods and upload capabilities.
  if(!providerKnown(provider)||method!=='GET'||url!==CATALOG[provider].url)fail('scope_refused');
  return new URL(url);
}
export function assertIntent(intent){
  if(!intent||typeof intent!=='object'||Array.isArray(intent)||Object.keys(intent).length!==2||!Object.hasOwn(intent,'provider')||!Object.hasOwn(intent,'operation')||!providerKnown(intent.provider)||intent.operation!=='list_models') fail('scope_refused');
  return intent.provider;
}
export function assertFixtureEnv(env){
  if(env.FELIC_CONNECT_MODE!==MODE||env.FELIC_PAID_ENABLED!=='false'||env.FELIC_LIVE_NETWORK!=='false'||['GEMINI_API_KEY','GOOGLE_API_KEY','OPENAI_API_KEY','NODE_TLS_REJECT_UNAUTHORIZED','NODE_OPTIONS','SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','https_proxy','http_proxy','all_proxy','NODE_USE_ENV_PROXY'].some(k=>Object.hasOwn(env,k)))fail('offline_locked');
}
export const safeStatus = () => ({mode:MODE,simulated:true,paid_enabled:false,live_network:false,credential_configured:false,price_verified:false,generation_entitlement_verified:false,metadata_live_released:METADATA_LIVE_RELEASED,paid_released:PAID_RELEASED});
export function safeFailure(err){return err instanceof ScopeError&&ERROR_CODES.includes(err.code)?err.code:'transport_failed';}
