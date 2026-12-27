// Offline preview services. Startup never reads a provider key or opens
// external TLS; the only transport instantiated is the metadata fixture.
import {assertFixtureEnv,fail} from './policy.mjs';
import {assertNoProviderMount,readOwnedSecret} from './secrets.mjs';
import {makeServer,peerCall} from './http.mjs';
const env=process.env;
try{
  assertFixtureEnv(env);if(process.getuid()===0)fail("offline_locked");assertNoProviderMount();
  const role=env.FELIC_CONNECT_ROLE;
  const cfg={role};
  if(role==='worker'){
    cfg.operatorToken=readOwnedSecret('/run/felic-operator','operator');
    cfg.internalToken=readOwnedSecret('/run/felic-internal','internal');
    cfg.callDispatcher=(p,a)=>peerCall('http://dispatcher:8080',p,a);
  }else if(role==='dispatcher'){
    cfg.internalToken=readOwnedSecret('/run/felic-internal','internal');
  }else if(['openai','gemini'].includes(role)){
    cfg.callWorker=(p,a)=>peerCall('http://worker:8080',p,a);
  }else fail('offline_locked');
  const server=makeServer(cfg);
  server.listen(8080,'0.0.0.0',()=>console.log('Connectivity fixture ready (no provider traffic).'));
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close(()=>process.exit(0)));
}catch{console.error('Connectivity fixture startup blocked.');process.exit(1);}
