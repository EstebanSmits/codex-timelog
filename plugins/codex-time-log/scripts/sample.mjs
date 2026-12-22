import { validateConfig } from '../lib/config.mjs';
import { buildReport, renderReport } from '../lib/report.mjs';
const config = validateConfig({timeZone:'America/Chicago'});
const events = [
  ['15:00','input','human','demo1','app','#42'],
  ['15:04','agent_activity','agent','demo1','app','#42'],
  ['15:10','agent_end','agent','demo1','app','#42'],
  ['15:05','input','human','demo2','web',null],
  ['15:12','agent_end','agent','demo2','web',null]
].map(([time,event,actor,session,repository,ticket])=>({
  schema:'timelog.event/1',tool:'codex',ts:'2026-01-05T'+time+':00Z',
  event,actor,session,repository,ticket,source:'history',quality:'observed'
}));
console.log(renderReport(buildReport(events,config,{from:'2026-01-05',to:'2026-01-05',group:'timesheet'}),'markdown'));
