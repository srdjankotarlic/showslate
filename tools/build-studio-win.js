'use strict';
const { build, Platform, Arch }=require('electron-builder');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const studioVersion='0.12.0-studio.3';
const productName='ShowSlate Studio';
const info={
  commit:'5adc673-dirty',commitFull:'5adc6731d5806f7ab988c9d0bcb715233551f091',dirty:true,
  buildTimestamp:new Date().toISOString(),source:'Windows Studio local',version:studioVersion
};
fs.writeFileSync(path.join(root,'build-info.json'),JSON.stringify(info,null,2)+'\n');
const config={
  ...require('../package.json').build,
  win:{...require('../package.json').build.win,icon:'build/studio.png'},
  appId:'com.srdjankotarlic.showslate.studio',productName,
  extraMetadata:{name:'showslate-studio',productName,version:studioVersion},
  directories:{buildResources:'build',output:process.env.SHOWSLATE_STUDIO_OUTPUT||'artifacts/generated/windows-studio3'},
  nsis:{oneClick:false,perMachine:false,allowElevation:false,allowToChangeInstallationDirectory:true,
    createDesktopShortcut:true,createStartMenuShortcut:true,shortcutName:productName,
    artifactName:'ShowSlate-Studio-Setup-${version}.${ext}'},
  portable:{artifactName:'ShowSlate-Studio-${version}-portable.${ext}'}
};
console.log('LOCAL STUDIO',info);
build({projectDir:root,targets:Platform.WINDOWS.createTarget(null,Arch.x64),publish:'never',config})
  .then(paths=>console.log('STUDIO_BUILD_OK',paths)).catch(error=>{console.error(error);process.exitCode=1;});

