import {escapeHtml as esc} from './email-core.mjs?v=48';
import {duration,summarize} from './time-tracking-core.mjs?v=48';
const TZ='America/Sao_Paulo';
const day=value=>new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,dateStyle:'short'}).format(new Date(value));
const hour=value=>new Intl.DateTimeFormat('pt-BR',{timeZone:TZ,timeStyle:'short'}).format(new Date(value));
const end=r=>day(r.started_at)===day(r.ended_at)?hour(r.ended_at):day(r.ended_at)+' '+hour(r.ended_at);
export const monthName=month=>new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC',month:'long',year:'numeric'}).format(new Date(month+'-01T00:00:00Z'));

const LOGO_LIMIT=300000;
// Converte para PNG e reduz: a logo fica leve e o arquivo original nunca é guardado.
export async function readLogo(file){
 let image;
 try{image=await createImageBitmap(file);}catch{throw new Error('Não foi possível ler a imagem. Use um arquivo PNG ou JPG.');}
 let scale=Math.min(1,600/image.width,240/image.height);
 for(;;){
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  const data=canvas.toDataURL('image/png');
  if(data.length<=LOGO_LIMIT)return data;
  scale*=.8;
 }
}

// Só períodos encerrados e válidos entram no relatório, do mais antigo para o mais novo.
export const reportRows=rows=>rows.filter(r=>r.ended_at&&!r.is_voided).sort((a,b)=>new Date(a.started_at)-new Date(b.started_at));

export function reportHtml({rows,month,person,company,all,logo}){
 const s=summarize(rows);
 return '<header>'+(logo?'<img alt="" src="'+esc(logo)+'">':'')+'<div><h1>Relatório de controle de tempo</h1><p><b>'+esc(company)+'</b></p></div></header>'+
  '<p>Mês: <b>'+esc(monthName(month))+'</b> • Empresas: <b>'+esc(all?'Todas':company)+'</b> • Pessoa: <b>'+esc(person)+'</b></p>'+
  (rows.length?'<table><thead><tr>'+(all?'<th>Empresa</th>':'')+'<th>Data</th><th>Início</th><th>Fim</th><th>Pausas</th><th>Tempo</th><th>Observação</th></tr></thead><tbody>'+
  rows.map(r=>'<tr>'+(all?'<td>'+esc(r.company_name||'—')+'</td>':'')+'<td>'+day(r.started_at)+'</td><td>'+hour(r.started_at)+'</td><td>'+end(r)+'</td><td>'+duration(r.paused_seconds)+'</td><td>'+duration(r.worked_seconds)+'</td><td class="time-observation">'+esc(r.observation||'')+'</td></tr>').join('')+'</tbody></table>':'<p class="print-empty"><b>'+'O mês de '+esc(monthName(month))+' não possui horas registradas '+(all?'em nenhuma empresa':'para '+esc(company))+'.</b></p>')+
  (all&&rows.length?'<h2>Total por empresa</h2><table><thead><tr><th>Empresa</th><th>Tempo</th></tr></thead><tbody>'+s.companies.map(c=>'<tr><td>'+esc(c.name||'—')+'</td><td>'+duration(c.seconds)+'</td></tr>').join('')+'</tbody></table>':'')+
  '<p class="print-total">Total do mês: <b>'+duration(s.total)+'</b></p>'+
  '<footer>Tempo com as pausas descontadas, horário de Brasília. Períodos em andamento não entram. Emitido em '+day(new Date())+' às '+hour(new Date())+'.</footer>';
}

export async function printReport(options){
 document.querySelector('.print-report')?.remove();
 const report=document.createElement('section');report.className='print-report';
 report.innerHTML=reportHtml(options);
 document.body.append(report);
 // Sem esperar a imagem, a primeira impressão pode sair sem a logo.
 await report.querySelector('img')?.decode().catch(()=>{});
 const title=document.title;
 // O título vira o nome sugerido do arquivo ao salvar em PDF.
 document.title='Relatório de tempo - '+(options.all?'Todas as empresas':options.company)+' - '+options.month;
 window.addEventListener('afterprint',()=>{document.title=title;report.remove();},{once:true});
 window.print();
}
