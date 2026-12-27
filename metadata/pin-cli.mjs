// Used only by root init, before dropping capabilities. Prints only the vetted IP.
import {loadPin} from './guard.mjs';
import {assertStartup} from './policy.mjs';
try{assertStartup(process.env);console.log(loadPin(process.env.FELIC_METADATA_PROVIDER).ipv4);}
catch{console.error('BLOCKED: invalid metadata pin or operator gate');process.exit(1);}
