export const WARN_SECONDS=30*60;
const TZ='America/Sao_Paulo';
export const localDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ}).format(new Date(value));
export function clock(seconds){
  const s=Math.max(0,Math.floor(seconds));
  return [s/3600,s%3600/60,s%60].map(v=>String(Math.floor(v)).padStart(2,'0')).join(':');
}
export function duration(seconds){
  const minutes=Math.round(Math.max(0,seconds)/60);
  return minutes<60?`${minutes} min`:`${Math.floor(minutes/60)} h ${String(minutes%60).padStart(2,'0')} min`;
}
export function monthRange(month){
  const [y,m]=month.split('-').map(Number);
  return {from:`${month}-01`,to:`${month}-${String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')}`};
}
export function toLocalInput(value){
  if(!value) return '';
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
// O Brasil não adota horário de verão: Brasília é sempre UTC-3.
export function fromLocalInput(value){
  if(!value) return null;
  const date=new Date(`${value.length===16?value+':00':value}-03:00`);
  if(Number.isNaN(date.getTime())) throw new Error('Data ou hora inválida.');
  return date.toISOString();
}
// O tempo por nota é uma média: só entram períodos que tiveram alguma nota lançada.
export function summarize(rows){
  const valid=rows.filter(r=>!r.is_voided);
  const total=valid.reduce((s,r)=>s+r.worked_seconds,0);
  const withNotes=valid.filter(r=>r.notes?.length);
  const notes=withNotes.reduce((s,r)=>s+r.notes.length,0);
  const days=new Map(),companies=new Map();
  for(const r of valid){
    const key=[localDay(r.started_at),r.user_id,r.client_id||''].join('|');
    const day=days.get(key)||{day:localDay(r.started_at),user_name:r.user_name,company_name:r.company_name,seconds:0,notes:0};
    day.seconds+=r.worked_seconds;day.notes+=r.notes?.length||0;days.set(key,day);
    const company=companies.get(r.client_id||'')||{id:r.client_id||'',name:r.company_name,seconds:0};
    company.seconds+=r.worked_seconds;companies.set(company.id,company);
  }
  return {total,notes,average:notes?withNotes.reduce((s,r)=>s+r.worked_seconds,0)/notes:null,
    companies:[...companies.values()].sort((a,b)=>b.seconds-a.seconds),
    days:[...days.values()].sort((a,b)=>b.day.localeCompare(a.day))};
}
// Aceita o CNPJ numérico e o alfanumérico (14 posições).
export const formatCnpj=value=>/^[0-9A-Z]{14}$/.test(value||'')?value.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/,'$1.$2.$3/$4-$5'):value||'';
