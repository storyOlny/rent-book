import { runCheck } from './mysql-check.mjs'

// This standalone bundle needs no website files, npm install or existing ledger.
await runCheck(process.argv.slice(2), '--prompt')
