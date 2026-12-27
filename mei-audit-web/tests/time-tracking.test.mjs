import assert from 'node:assert/strict';
import fs from 'node:fs';
import {clock,duration,monthRange,toLocalInput,fromLocalInput,localDay,summarize,formatCnpj} from '../time-tracking-core.mjs';

assert.equal(clock(3725),'01:02:05');
assert.equal(clock(-3),'00:00:00');
assert.equal(duration(59*60),'59 min');
assert.equal(duration(3600+5*60),'1 h 05 min');
assert.deepEqual(monthRange('2028-02'),{from:'2028-02-01',to:'2028-02-29'});
assert.equal(localDay('2026-12-27T02:30:00Z'),'2026-12-26','o dia segue o horário de Brasília');
assert.equal(toLocalInput('2026-12-27T02:30:15Z'),'2026-12-26T23:30:15');
assert.equal(fromLocalInput('2026-12-26T23:30:15'),'2026-12-27T02:30:15.000Z');
assert.equal(fromLocalInput('2026-12-26T23:30'),'2026-12-27T02:30:00.000Z');
assert.throws(()=>fromLocalInput('x'));

const row=(id,start,seconds,notes=[],extra={})=>({id,user_id:'u',user_name:'A',started_at:start,worked_seconds:seconds,notes,...extra});
const s=summarize([
  row(1,'2026-12-26T12:00:00Z',1800,[{},{},{}]),
  row(2,'2026-12-26T18:00:00Z',600),
  row(3,'2026-12-25T12:00:00Z',900,[{}]),
  row(4,'2026-12-25T15:00:00Z',9999,[],{is_voided:true})
]);
assert.equal(s.total,3300,'período anulado não conta');
assert.equal(s.notes,4);
assert.equal(s.average,675,'a média ignora períodos sem nota');
assert.deepEqual(s.days.map(d=>[d.day,d.seconds,d.notes]),[['2026-12-26',2400,3],['2026-12-25',900,1]]);
assert.equal(summarize([]).average,null);
const split=summarize([
  row(5,'2026-12-26T12:00:00Z',600,[],{client_id:null,company_name:'Principal'}),
  row(6,'2026-12-26T14:00:00Z',900,[],{client_id:'b',company_name:'Beta'}),
  row(7,'2026-12-26T15:00:00Z',300,[],{client_id:'b',company_name:'Beta'})
]);
assert.deepEqual(split.companies,[{id:'b',name:'Beta',seconds:1200},{id:'',name:'Principal',seconds:600}]);
assert.equal(split.days.length,2,'o dia separa as empresas');
assert.equal(formatCnpj('12ABC34501DE35'),'12.ABC.345/01DE-35');
assert.equal(formatCnpj(null),'');

for(const file of ['20261226130000_time_tracking.sql','20261226140000_time_clients.sql','20261226150000_time_observation_edit.sql','20261227200000_time_logos.sql']){
  const sql=fs.readFileSync(new URL('../../supabase/migrations/'+file,import.meta.url),'utf8');
  assert.doesNotMatch(sql,/(update|insert into|delete from|alter table) public\.mei_(hour_entries|piece_entries|closures|contracts|invoices)/i,'o controle de tempo não pode alterar pagamentos');
}
console.log('OK - controle de tempo: cálculos, fuso e isolamento de pagamentos aprovados.');
