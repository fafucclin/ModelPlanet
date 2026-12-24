export type CompanionPreferences={enabled:boolean;motion:boolean;quiet:boolean;share_context:boolean;save_history:boolean;answer_style:'concise'|'detailed';reader_size:'normal'|'large'};
export const defaultCompanion:CompanionPreferences={enabled:true,motion:true,quiet:false,share_context:true,save_history:true,answer_style:'concise',reader_size:'normal'};
export function companionPreferences(value:string|null,signedIn=false):CompanionPreferences{
 const defaults=signedIn?{...defaultCompanion,share_context:false}:defaultCompanion;
 try{const p=JSON.parse(value||'{}');return {...defaults,...Object.fromEntries(Object.keys(defaultCompanion).filter(k=>typeof defaultCompanion[k as keyof CompanionPreferences]==='boolean'?typeof p[k]==='boolean':k==='answer_style'?['concise','detailed'].includes(p[k]):k==='reader_size'?['normal','large'].includes(p[k]):false).map(k=>[k,p[k]]))};}catch{return {...defaults};}
}
export type MechanismEvidence={model_id:string;run_id:string|null;row_id:string|null;reference_run_id?:string|null;draft_changed:boolean;busy:boolean};
export type PetContext={view:string;room?:number;chapter?:number;lesson_id:string|null;run_id:string|null;draft_changed:boolean;model_id?:string|null;row_id?:string|null;reference_run_id?:string|null};
export function floatingPosition(x:number,y:number,width:number,height:number,viewportWidth:number,viewportHeight:number){return{x:Math.min(Math.max(8,viewportWidth-width-8),Math.max(8,x)),y:Math.min(Math.max(76,viewportHeight-height-8),Math.max(76,y))};}
export type PetAction={type:'lesson'|'run'|'classification';id:string;label:string}|{type:'course';room:number;id:string;activity?:number;label:string};
export type PetMessage={id:string;session_id:string;question:string;answer:string|null;state:string;created_at:string;completed_at?:string;mode?:'online'|'rules'|'guided';notice?:string;model?:string;context_label:string;actions?:PetAction[];reasoning_effort?:string;provider_effort?:string;usage?:{total_tokens?:number}};
