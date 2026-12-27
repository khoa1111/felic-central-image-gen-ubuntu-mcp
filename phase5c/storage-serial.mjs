// Preserve accepted storage implementation and its strict symlink checks.
// One Phase 5C worker owns the ledger; serialize shared output-tree writes
// across its two provider queues, but leave provider fixture calls concurrent.
import {LocalProductionStorage} from '../production/local-storage.mjs';
const pending=new Map();
function serial(root,fn){
 const task=(pending.get(root)??Promise.resolve()).then(fn);
 const tail=task.then(()=>{},()=>{});
 pending.set(root,tail);
 return task.finally(()=>{if(pending.get(root)===tail)pending.delete(root);});
}
export class CombinedPreviewStorage extends LocalProductionStorage{
 init(){return serial(this.output,()=>super.init());}
 save(...args){return serial(this.output,()=>super.save(...args));}
 batchManifest(...args){return serial(this.output,()=>super.batchManifest(...args));}
 contactSheet(...args){return serial(this.output,()=>super.contactSheet(...args));}
}
