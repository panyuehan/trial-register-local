// Test harness only: the container cannot create UNIX domain sockets.
// Production main.cjs retains Electron's single-instance lock.
const {app}=require('electron');const path=require('node:path');
app.setPath('userData',process.env.TRIAL_TEST_DATA||'/tmp/trial-desktop-test');
app.requestSingleInstanceLock=()=>true;
require('../src/main.cjs');
