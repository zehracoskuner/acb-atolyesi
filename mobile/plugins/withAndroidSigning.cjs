const { withAppBuildGradle } = require('expo/config-plugins');

const applySigning = 'apply from: file("../../plugins/android-signing.gradle")';

module.exports = function withAndroidSigning(config) {
  return withAppBuildGradle(config, project => {
    const gradle = project.modResults;
    if (gradle.language !== 'groovy') throw new Error('ACB Android signing expects a Groovy application build file.');
    const unguarded = /(\brelease\s*\{[\s\S]*?)^\s*signingConfig\s+(?:=\s*)?signingConfigs\.debug\b/m;
    gradle.contents = gradle.contents.replace(unguarded, '$1');
    if (!gradle.contents.includes(applySigning)) gradle.contents += `\n${applySigning}\n`;
    return project;
  });
};
