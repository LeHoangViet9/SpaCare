// Optional browser suite: requires @playwright/test and a local Chromium installation.
import {defineConfig} from '@playwright/test';
const port=Number(process.env.SPACARE_UI_PORT||3219);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid local UI fixture port');
const baseURL=`http://127.0.0.1:${port}`;
export default defineConfig({testDir:'tests',testMatch:'input-ui.spec.mjs',outputDir:'outputs/input-ui',use:{baseURL,browserName:'chromium',launchOptions:process.env.SPACARE_TEST_CHROME?{executablePath:process.env.SPACARE_TEST_CHROME}:{}},webServer:process.env.SPACARE_UI_EXTERNAL_SERVER?undefined:{command:'node scripts/test-input-ui.mjs',url:baseURL+'/workspace/packages',reuseExistingServer:false},projects:[{name:'desktop',use:{viewport:{width:1440,height:900}}},{name:'mobile',use:{viewport:{width:390,height:844},isMobile:true,hasTouch:true}}]});
