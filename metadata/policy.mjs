// Owner-run one-shot metadata-only release. No generation transport exists.
// Phase 5B.2A connectivity/ code stays unchanged.
import {CATALOG,assertEndpoint,providerKnown,MAX_METADATA_BYTES,TIMEOUT_MS} from '../connectivity/policy.mjs';
import {isPublicIPv4} from '../connectivity/https-transport.mjs';
export {CATALOG,assertEndpoint,providerKnown,MAX_METADATA_BYTES,TIMEOUT_MS,isPublicIPv4};
export const MODE='metadata-probe';
export const PAID_RELEASED=false;
export const MAX_PIN_AGE_MS=15*60*1000;
export const CODES=Object.freeze(['scope_refused','startup_locked','credential_unavailable','egress_unverified','pin_invalid','provider_auth_failed','provider_throttled','provider_unavailable','redirect_refused','invalid_metadata','response_too_large','timeout','transport_failed']);
export class ProbeError extends Error{constructor(code){super(CODES.includes(code)?code:'scope_refused');this.code=this.message;}}
export function fail(code){throw new ProbeError(code);}
export const safeError=err=>err instanceof ProbeError&&CODES.includes(err.code)?err.code:'transport_failed';
export const flags=(simulated=false)=>({mode:MODE,simulated,paid_enabled:false,paid_released:false,price_verified:false,generation_entitlement_verified:false,metadata_operation:'list_models',generation_calls:0,upload_calls:0});
export function validatePins(data,provider,now=Date.now()){
  if(!providerKnown(provider)||!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='created_ms,ipv4,provider,version'||data.version!==1||data.provider!==provider||!Number.isSafeInteger(data.created_ms)||data.created_ms>now||now-data.created_ms>MAX_PIN_AGE_MS||!isPublicIPv4(data.ipv4))fail('pin_invalid');
  return Object.freeze({provider,ipv4:data.ipv4,created_ms:data.created_ms});
}
export function assertStartup(env){
  const forbidden=['GEMINI_API_KEY','GOOGLE_API_KEY','OPENAI_API_KEY','NODE_TLS_REJECT_UNAUTHORIZED','NODE_OPTIONS','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','SSL_CERT_DIR','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_USE_ENV_PROXY'];
  if(env.FELIC_METADATA_MODE!==MODE||env.FELIC_METADATA_OPERATOR_APPROVED!=='true'||env.FELIC_PAID_ENABLED!=='false'||env.FELIC_LIVE_NETWORK!=='metadata-only'||!providerKnown(env.FELIC_METADATA_PROVIDER)||forbidden.some(k=>Object.hasOwn(env,k)))fail('startup_locked');
}
