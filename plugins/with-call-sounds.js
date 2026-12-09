const { IOSConfig, withMainApplication, withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');

module.exports = function withCallSounds(config) {
  config = withMainApplication(config, value => {
    if (!value.modResults.contents.includes('add(CallSoundsPackage())')) {
      value.modResults.contents = value.modResults.contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n          add(CallSoundsPackage())',
      );
      if (!value.modResults.contents.includes('add(CallSoundsPackage())'))
        throw new Error('Could not register CallSoundsPackage in MainApplication');
    }
    // Record crashes from the very start of the app process.
    if (!value.modResults.contents.includes('CrashRecorder.install(this)')) {
      value.modResults.contents = value.modResults.contents.replace(
        /override fun onCreate\(\) \{\s*super\.onCreate\(\)/,
        match => `${match}\n    CrashRecorder.install(this)`,
      );
      if (!value.modResults.contents.includes('CrashRecorder.install(this)'))
        throw new Error('Could not install CrashRecorder in MainApplication');
    }
    return value;
  });
    config = IOSConfig.XcodeProjectFile.withBuildSourceFile(config, {
      filePath: 'CallSoundsModule.swift',
      contents: fsSync.readFileSync(path.join(__dirname, '../native/CallSoundsModule.swift'), 'utf8'),
      overwrite: true,
    });
    config = IOSConfig.XcodeProjectFile.withBuildSourceFile(config, {
      filePath: 'CallSoundsBridge.m',
      contents: fsSync.readFileSync(path.join(__dirname, '../native/CallSoundsBridge.m'), 'utf8'),
      overwrite: true,
    });
  return withDangerousMod(config, ['android', async value => {
    const packageName = value.android?.package;
    if (!packageName) throw new Error('Android package is required for call sounds');
    const source = await fs.readFile(path.join(value.modRequest.projectRoot, 'native/CallSoundsPackage.kt'), 'utf8');
    const target = path.join(value.modRequest.platformProjectRoot, 'app/src/main/java', ...packageName.split('.'));
    await fs.mkdir(target, {recursive: true});
    await fs.writeFile(path.join(target, 'CallSoundsPackage.kt'), source.replace('package com.anonymous.aasaitalk', `package ${packageName}`));
    return value;
  }]);
};
