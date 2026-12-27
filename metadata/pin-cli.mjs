// Used only by root init, before dropping capabilities. Prints only the vetted IP.
import {loadPin} from './guard.mjs';
import {assertStartup,safeError} from './policy.mjs';
try{assertStartup(process.env);console.log(loadPin(process.env.FELIC_METADATA_PROVIDER).ipv4);}
catch(e){console.error('BLOCKED: pin CLI '+safeError(e));process.exit(1);}
