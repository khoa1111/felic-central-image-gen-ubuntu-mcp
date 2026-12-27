// Approved one-shot Phase 5D scope. No arbitrary URLs, prompts, model
// choices, references, edits, uploads, retries, or configurable budget.
import {validatePins} from '../metadata/policy.mjs';
import {checkProcessState,loadPin} from '../metadata/guard.mjs';
import {readFileSync,readlinkSync} from 'node:fs';
export const APPROVAL='phase5d-one-shot-1250-milli';
export const TOTAL_MILLI=1250;
export const TIMEOUT_MS=300000;
export const MAX_RESPONSE_BYTES=96000000;
export const MAX_IMAGE_BYTES=48000000;
const prompt='A single polished cobalt-blue metallic sphere, centered on a neutral gray studio background with soft studio lighting. One original image, no text, no logo.';
const openaiBody={model:'gpt-image-2.6-flare',prompt,size:'3840x2160',quality:'high',complexity:'low',background:'opaque',output_format:'png',n:1};
// Preserve the reviewed, existing Felic Gemini generateContent request shape.
// One image modality and default single candidate, no tools/grounding/uploads.
const geminiBody={contents:[{parts:[{text:prompt}]}],generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:'1:1',imageSize:'4K'}}};
export const TARGETS=Object.freeze({
 gemini:Object.freeze({model:'gemini-nano-banana-3',host:'generativelanguage.googleapis.com',path:'/v1beta/models/gemini-nano-banana-3:generateContent',width:4096,height:4096,reservation_milli:250,body:JSON.stringify(geminiBody),request_id:'phase5d-canary-gemini-001'}),
 openai:Object.freeze({model:'gpt-image-2.6-flare',host:'api.openai.com',path:'/v1/images/generations',width:3840,height:2160,reservation_milli:1000,body:JSON.stringify(openaiBody),request_id:'phase5d-canary-openai-001'})
});
const codes=new Set(['scope_refused','startup_locked','pin_invalid','egress_unverified','credential_unavailable','output_unavailable','attempt_already_reserved','provider_auth_failed','provider_throttled','provider_rejected','redirect_refused','invalid_response','response_too_large','no_final_image','multiple_final_images','dimension_mismatch','timeout','transport_or_storage_unknown']);
export class CanaryError extends Error{constructor(code){super(codes.has(code)?code:'scope_refused');this.code=this.message;}}
export function fail(code){throw new CanaryError(code);}
export function safeError(e){return e instanceof CanaryError?e.code:'transport_or_storage_unknown';}
export function target(provider){if(typeof provider!=='string'||!Object.hasOwn(TARGETS,provider))fail('scope_refused');return TARGETS[provider];}
export function assertStartup(env){
 const p=env.FELIC_CANARY_PROVIDER,mode=env.FELIC_CANARY_MODE;
 const forbidden=['GEMINI_API_KEY','GOOGLE_API_KEY','OPENAI_API_KEY','NODE_TLS_REJECT_UNAUTHORIZED','NODE_OPTIONS','NODE_DEBUG','NODE_DEBUG_NATIVE','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','SSL_CERT_DIR','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_USE_ENV_PROXY'];
 target(p);
 if(env.FELIC_CANARY_APPROVAL!==APPROVAL||!['guard','live'].includes(mode)||env.FELIC_PAID_ENABLED!==(mode==='live'?'true':'false')||env.FELIC_LIVE_NETWORK!==(mode==='live'?'canary-paid':'canary-guard')||forbidden.some(k=>Object.hasOwn(env,k)))fail('startup_locked');
 return {provider:p,mode};
}
export function guardedStartup(env){
 const selected=assertStartup(env);
 try{
 checkProcessState({uid:process.getuid(),gid:process.getgid(),status:readFileSync('/proc/self/status','utf8'),netns:readlinkSync('/proc/self/ns/net'),hostNetns:env.FELIC_HOST_NETNS,ipv6All:readFileSync('/proc/sys/net/ipv6/conf/all/disable_ipv6','utf8').trim(),ipv6Default:readFileSync('/proc/sys/net/ipv6/conf/default/disable_ipv6','utf8').trim(),egressAttested:env.FELIC_EGRESS_ATTESTED});
 if(String(process.getuid())!==env.FELIC_PROBE_UID||String(process.getgid())!==env.FELIC_PROBE_GID)fail('egress_unverified');
 }catch{fail('egress_unverified');}
 return selected;
}
export function pinFor(provider){try{return {version:1,...loadPin(provider)};}catch{fail('pin_invalid');}}
export function checkedPin(pin,provider){try{return validatePins(pin,provider);}catch{fail('pin_invalid');}}
export function reportBase(provider,simulated){
 const t=target(provider);
 return {mode:'phase5d-canary',provider,request_id:t.request_id,model:t.model,expected_width:t.width,expected_height:t.height,reservation_milli_usd:t.reservation_milli,combined_reservation_limit_milli_usd:TOTAL_MILLI,hard_billing_cap:false,simulated,paid_enabled:!simulated,upload_calls:0,actual_cost_usd:null};
}
