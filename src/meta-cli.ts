import { startMetaOAuth, showMetaAccount } from './meta-auth.js';
const command = process.argv[2] || 'account';
if (command === 'auth') await startMetaOAuth();
else if (command === 'account' || command === 'check') await showMetaAccount();
else throw new Error(`Unknown Meta command '${command}'. Use auth or account.`);
