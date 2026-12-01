import { api, ApiError } from './auth';
import type { AuthSession } from './auth';
import type { AppData,Workout } from './types';
import { expireInactiveSession } from './sessionLogic';
export const LEGACY_STUDENT_KEY='meu-treino:v1:henrique-local';
export const LEGACY_TEACHER_KEY='tatugym:dev:teacher-workspace:v1';
type StudentState={data:AppData;checkins:Record<string,true>;revision:number;assignedPlans?:Workout[]};
let state:StudentState;
let userId='';
let saving:Promise<void>|null=null;
let generation=0;
let error='';
const pendingKey=()=>`forja:pending:${userId}`;
const preservedPendingPrefix=(id:string)=>`forja:preserved-pending:${id}:`;
function preservePending(original:string) {
  // Write the exact backup before retiring this draft from automatic saving.
  const backupKey=`${preservedPendingPrefix(userId)}${Date.now()}:${Math.random().toString(36).slice(2)}`;
  localStorage.setItem(backupKey,original);
  if(localStorage.getItem(pendingKey())===original) localStorage.removeItem(pendingKey());
}
const emit=()=>window.dispatchEvent(new Event('forja:data'));
export const readStudent=()=>state;
export function viewStudent() {
  const workouts = [...state.data.workouts, ...(state.assignedPlans ?? [])].sort((a,b) =>
    a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id));
  const prescription = state.data.workoutPrescription;
  if (prescription?.restAfterCycle && Array.isArray(prescription.planIds)) {
    const order = new Map(prescription.planIds.map((id, index) => [id, index]));
    const position = (id: string) => order.get(id.slice(id.lastIndexOf(':') + 1)) ?? order.size;
    workouts.sort((a, b) => position(a.id) - position(b.id));
  }
  return { ...state.data, workouts };
}
export const persistenceError=()=>error;
export function exportPreservedData(session:AuthSession) {
  const keys=Object.keys(localStorage).filter(key=>key===`forja:pending:${session.userId}`||key.startsWith(preservedPendingPrefix(session.userId))||(session.role==='ALUNO'&&session.login==='henrique'&&(key===LEGACY_STUDENT_KEY||key.startsWith(`${LEGACY_STUDENT_KEY}:`))));
  const backup={exportedAt:new Date().toISOString(),records:Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)]))};
  if(session.role==='PROFESSOR') {
    const raw=localStorage.getItem(LEGACY_TEACHER_KEY);
    if(raw) {
      const value=JSON.parse(raw);const legacyId=session.login==='professor'?'teacher-demo-1':session.login==='professor2'?'teacher-demo-2':session.userId;
      backup.records[LEGACY_TEACHER_KEY]=JSON.stringify({version:value.version,profiles:{[legacyId]:value.profiles?.[legacyId]},...Object.fromEntries(['students','plans','assessments','library','activities'].map(k=>[k,(value[k]??[]).filter((row:{teacherId:string})=>row.teacherId===legacyId)]))});
    }
  }
  const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='forja-dados-preservados.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function digest(value:string) {const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');}
export async function prepareData(session:AuthSession): Promise<string | undefined> {
  if(session.mustChangePassword) return;
  if(session.role==='PROFESSOR') {
    const raw=localStorage.getItem(LEGACY_TEACHER_KEY);
    if(raw) {
      const value=JSON.parse(raw);const legacyId=session.login==='professor'?'teacher-demo-1':session.login==='professor2'?'teacher-demo-2':session.userId;
      if(value.version!==1 || !value.profiles || !['students','plans','assessments','library','activities'].every(k=>Array.isArray(value[k]))) throw new Error('Dados locais do professor incompatíveis. O original foi preservado.');
      const own={...value,profiles:value.profiles[legacyId]?{[legacyId]:value.profiles[legacyId]}:{},...Object.fromEntries(['students','plans','assessments','library','activities'].map(k=>[k,value[k].filter((row:{teacherId:string})=>row.teacherId===legacyId)]))};
      if(Object.keys(own.profiles).length || ['students','plans','assessments','library','activities'].some(k=>own[k].length)) {
        const marker=`forja:migrated:${session.userId}:${await digest(JSON.stringify(own))}`;
        if(!localStorage.getItem(marker)) {await api('import-teacher',own);await api('teacher');localStorage.setItem(marker,'verified');}
      }
    }
    return;
  }
  userId=session.userId;error='';
  const raw=session.login==='henrique'?localStorage.getItem(LEGACY_STUDENT_KEY):null;
  const checkRaw=session.login==='henrique'?localStorage.getItem(`${LEGACY_STUDENT_KEY}:weekly-checkins`):null;
  state=await api<StudentState>('student');
  let localDataNotice: string | undefined;
  if(raw || checkRaw) {
    try {
    const original={data:raw?JSON.parse(raw):state.data,checkins:checkRaw?JSON.parse(checkRaw):{}};
    const marker=`forja:migrated:${userId}:${await digest(JSON.stringify(original))}`;
    if(!localStorage.getItem(marker)) {
      const receipt=await api<{alreadyImported?:boolean}>('import-student',original).catch((reason:unknown)=>{
        if(reason instanceof ApiError && reason.status===409) return null;
        throw reason;
      });
      const verified=await api<StudentState>('student');
      if(receipt) {
        const expected={...original.data,user:{...original.data.user,id:userId}};
        if(!receipt.alreadyImported && (canonical(expected)!==canonical(verified.data)||canonical(original.checkins)!==canonical(verified.checkins))) throw new Error('A verificação da transferência falhou. Os registros locais permanecem intactos.');
        localStorage.setItem(marker,'verified');
      } else {
        localDataNotice='Dados da conta em uso. Cópia antiga diferente preservada.';
      }
      state=verified;
    }
    } catch(reason) {
      // A legacy backup is optional; invalid data must not revoke a valid login.
      // Authentication and service errors still stop loading normally.
      if(!(reason instanceof SyntaxError) && !(reason instanceof ApiError && [400,422].includes(reason.status))) throw reason;
      localDataNotice='Dados da conta em uso. Não foi possível importar a cópia antiga deste dispositivo. O original foi preservado; exporte a cópia local para conciliar.';
    }
  }
  const pending=localStorage.getItem(pendingKey());
  if(pending) {
    try {
      const draft=JSON.parse(pending) as StudentState|null;
      if(!draft || typeof draft!=='object') preservePending(pending);
      else if(canonical(draft.data)===canonical(state.data)&&canonical(draft.checkins)===canonical(state.checkins)) localStorage.removeItem(pendingKey());
      else if(draft.revision===state.revision) {
        // Keep the verified server state until the API accepts the local draft.
        const saved=await api<{revision:number;data?:AppData;assignedPlans?:Workout[]}>('student',draft);
        state={...state,data:saved.data??draft.data,checkins:draft.checkins,revision:saved.revision,assignedPlans:saved.assignedPlans??state.assignedPlans};
        if(localStorage.getItem(pendingKey())===pending) localStorage.removeItem(pendingKey());
      } else preservePending(pending);
    } catch(reason) {
      if(!(reason instanceof SyntaxError) && !(reason instanceof ApiError && [400,409,422].includes(reason.status))) throw reason;
      if(reason instanceof ApiError && reason.status===409) state=await api<StudentState>('student');
      preservePending(pending);
    }
  }
  if(Object.keys(localStorage).some(key=>key.startsWith(preservedPendingPrefix(userId)))) {
    localDataNotice='Dados da conta em uso. Alterações locais pendentes foram preservadas em uma cópia separada. Exporte a cópia local para conciliar.';
  }
  const current = expireInactiveSession(state.data);
  if (current !== state.data) updateStudent(current);
  return localDataNotice;
}
function canonical(value:unknown):string {
  if(Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if(value && typeof value==='object') return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical((value as Record<string,unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function updateStudent(data:AppData,checkins=state.checkins) {
  state={...state,data:{...data,workouts:data.workouts.filter(w=>!w.id.startsWith('assigned:'))},checkins};generation++;
  try {localStorage.setItem(pendingKey(),JSON.stringify(state));error='Salvando no servidor…';}
  catch {error='Não foi possível guardar a cópia pendente neste dispositivo. Mantenha a página aberta e exporte seus dados.';emit();return;}
  emit();void flushStudent();
}
export async function flushStudent() {
  if(saving) return saving;
  saving=(async()=>{
    while(localStorage.getItem(pendingKey())) {
      const version=generation;const draft=state;
      try {
        const saved=await api<{revision:number;data?:AppData;assignedPlans?:Workout[]}>('student',draft);
        state={...state,revision:saved.revision,...(version===generation && saved.data?{data:saved.data,assignedPlans:saved.assignedPlans ?? state.assignedPlans}:{})};
        if(version===generation) {localStorage.removeItem(pendingKey());error='';}
        else localStorage.setItem(pendingKey(),JSON.stringify(state));
        emit();
      } catch(reason) {error=`${(reason as Error).message} Alterações pendentes preservadas neste dispositivo.`;emit();break;}
    }
  })().finally(()=>{saving=null;});
  return saving;
}
window.addEventListener('online',()=>{if(userId) void flushStudent();});
