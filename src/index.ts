import cron from 'node-cron';
import { env, assertConfig } from './config.js';
import { runOne } from './services/scheduler.js';
async function safeRun(){try{await runOne();}catch(e){console.error('Automation run failed:',e);}}
assertConfig();
if(process.argv.includes('--once')) await safeRun();
else {
 console.log(`LCN Social Automation running. Section=${env.activeSection}; timezone=${env.timezone}; publish=${env.publish}`);
 for(const t of env.times){const [h,m]=t.split(':').map(Number);cron.schedule(`${m} ${h} * * *`,()=>{void safeRun();},{timezone:env.timezone});console.log(`Scheduled daily at ${t} (${env.timezone})`);}
}
