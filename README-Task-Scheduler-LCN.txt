LOVE COATED NAIL - WINDOWS TASK SCHEDULER RUNNER

Files:
- run-lcn-social.bat
- run-lcn-social.ps1

INSTALL
1. Copy both files into the root of your LCN automation project, beside package.json and .env.
2. Make sure Node.js and npm work from a normal Command Prompt in that project folder.
3. Run run-lcn-social.bat once manually to test.
4. Logs are written to the project's logs folder.

META TOKEN BEHAVIOR
- More than 7 days remaining: normal publishing to Pinterest, Facebook and Instagram.
- 7 days or less remaining: Windows popup warning; Meta publishing continues while its token is valid.
- Recorded Meta User Token expired: Windows popup warning; Facebook and Instagram are paused. Pinterest continues.
- After re-running `npm run meta:auth` and obtaining a fresh token/expiry in .env, the next scheduled run can resume the still-pending Facebook/Instagram work without duplicating already-posted Pinterest pins.
- The runner does not auto-refresh Meta tokens. Meta OAuth must be completed manually when needed.
- Popups are limited to once per day per warning state. To see them, configure the scheduled task to run only when the user is logged on.

TASK SCHEDULER
1. Open Windows Task Scheduler -> Create Task.
2. General: choose "Run only when user is logged on" so the desktop popup can appear.
3. Triggers: add the required daily schedule(s).
4. Actions -> Start a program:
   Program/script: C:\Windows\System32\cmd.exe
   Add arguments: /c ""C:\FULL\PATH\TO\PROJECT\run-lcn-social.bat""
   Start in: C:\FULL\PATH\TO\PROJECT
5. Save and use Run to test.

IMPORTANT
- Keep .env private; never share it publicly.
- PUBLISH_ENABLED=true enables real publishing. Keep it false for preview.
- Meta expiry is based on META_USER_TOKEN_EXPIRES_AT in .env. If that value is missing or inaccurate, actual Meta API errors may still occur; Pinterest is isolated from Meta publishing failures by the scheduler.
