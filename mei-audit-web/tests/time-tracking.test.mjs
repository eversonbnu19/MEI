import assert from 'node:assert/strict';
import fs from 'node:fs';
import {clock,duration,monthRange,toLocalInput,fromLocalInput,localDay,summarize} from '../time-tracking-core.mjs';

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

const sql=fs.readFileSync(new URL('../../supabase/migrations/20261226130000_time_tracking.sql',import.meta.url),'utf8');
assert.doesNotMatch(sql,/(update|insert into|delete from|alter table) public\.mei_(hour_entries|piece_entries|closures|contracts|invoices)/i,'o controle de tempo não pode alterar pagamentos');
console.log('OK - controle de tempo: cálculos, fuso e isolamento de pagamentos aprovados.');
