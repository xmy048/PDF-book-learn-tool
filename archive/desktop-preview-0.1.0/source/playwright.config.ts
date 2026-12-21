import {defineConfig} from '@playwright/test';

export default defineConfig({
 testDir:'tests/e2e',
 use:{headless:true,launchOptions:{executablePath:process.env.ZHIYE_TEST_BROWSER||undefined}},
});
