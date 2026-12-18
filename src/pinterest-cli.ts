
import { showBoards, runPinterestOnly } from './pinterest-only.js';
const cmd=process.argv[2]||'preview';
if(cmd==='boards') await showBoards();
else if(cmd==='preview') await runPinterestOnly(false);
else if(cmd==='publish') await runPinterestOnly(true);
else throw new Error(`Unknown Pinterest command '${cmd}'. Use boards, preview, or publish.`);
