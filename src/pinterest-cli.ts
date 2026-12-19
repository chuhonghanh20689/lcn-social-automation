import { startPinterestOAuth } from './pinterest-auth.js';

import { showBoards, showBoardSections, runPinterestOnly } from './pinterest-only.js';
import { getPinterestAccount } from './providers/publishers.js';
const cmd=process.argv[2]||'preview';
if(cmd==='auth') await startPinterestOAuth();
else if(cmd==='boards') await showBoards();
else if(cmd==='sections') await showBoardSections();
else if(cmd==='account') { const a=await getPinterestAccount(); console.log('Pinterest account authorized by current token:'); console.log(JSON.stringify({username:a.username, account_type:a.account_type, profile_image:a.profile_image},null,2)); }
else if(cmd==='preview') await runPinterestOnly(false);
else if(cmd==='publish') await runPinterestOnly(true);
else throw new Error(`Unknown Pinterest command '${cmd}'. Use auth, account, boards, sections, preview, or publish.`);
