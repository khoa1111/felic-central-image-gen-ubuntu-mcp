import {assertStartup,pinFor,safeError} from './policy.mjs';
try{const {provider}=assertStartup(process.env);console.log(pinFor(provider).ipv4);}
catch(e){console.error('BLOCKED: canary pin CLI '+safeError(e));process.exitCode=1;}
