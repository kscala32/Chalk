import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalAssistant } from './ollama';
import { createSnapshot } from './proposals';
const board = { formatVersion:1, boardId:'board', revision:'revision', elements:[{id:'node',type:'rectangle',x:0,y:0,width:100,height:100}],files:{},receipts:[] };
const snapshot = createSnapshot(board,['node']);
const proposal = { schemaVersion:1,id:'generated',boardId:'board',snapshotId:snapshot.id,baseRevision:'revision',operations:[{type:'add',ref:'note',kind:'note',text:'Retry?',x:200,y:0,width:200,height:100}] };
function response(value: any) { return new Response(JSON.stringify({message:{content:JSON.stringify(value)},done:true})+'\n',{status:200}); }
afterEach(() => vi.unstubAllGlobals());
describe('bounded loopback-only Ollama requests',()=>{
    it('uses the shared schema, installed local model and bounded output',async()=>{
        const fetch = vi.fn().mockResolvedValue(response(proposal)); vi.stubGlobal('fetch',fetch);
        const result=await new LocalAssistant().generate(snapshot,'Add a retry question',board);
        expect(result.proposal).toEqual(proposal);
        expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1:11434/api/chat');
        const options=fetch.mock.calls[0][1]; expect(options.redirect).toBe('error');
        const payload=JSON.parse(options.body); expect(payload.model).toBe('qwen3:14b');expect(payload.think).toBe(false);expect(payload.options.num_predict).toBe(2500);expect(payload.format).toHaveProperty('$defs');
    });
    it('rejects untrusted out-of-scope responses',async()=>{
        vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response({...proposal,operations:[{type:'move',id:'unshared',x:10,y:10}]})));
        await expect(new LocalAssistant().generate(snapshot,'Move something',board)).rejects.toThrow();
    });
    it('reports unavailable service without editing the board',async()=>{
        vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('Connection refused')));
        await expect(new LocalAssistant().generate(snapshot,'Add note',board)).rejects.toThrow('unavailable'); expect(board.elements).toHaveLength(1);
    });
    it('allows cancellation and starts a new job afterward',async()=>{
        vi.stubGlobal('fetch',vi.fn((_url,options)=>new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason)))));
        const assistant=new LocalAssistant();const pending=assistant.generate(snapshot,'Add note',board);
        await expect(assistant.generate(snapshot,'Another',board)).rejects.toThrow('already');
        assistant.cancel();await expect(pending).rejects.toThrow('cancelled');
        vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response(proposal)));
        expect((await assistant.generate(snapshot,'Retry',board)).proposal.id).toBe('generated');
    });
    it('rejects incomplete streamed output',async()=>{
        vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({message:{content:'{}'}})+'\n')));
        await expect(new LocalAssistant().generate(snapshot,'Add note',board)).rejects.toThrow('interrupted');
    });
});
