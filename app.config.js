const { withXcodeProject } = require('expo/config-plugins');

const jvmResourcePhase = 'Copy Marco JVM runtime';

function configureJVMProject(project) {
  for (const configuration of Object.values(project.pbxXCBuildConfigurationSection())) {
    const settings = configuration?.buildSettings;
    if (!settings) continue;
    settings.ENABLE_DEBUG_DYLIB = 'NO';
    if (process.env.MARCO_JVM_TARGET === 'simulator') settings.ARCHS = 'arm64';
  }

  const targets = Object.entries(project.pbxNativeTargetSection()).filter(([, target]) =>
    target?.productType === '"com.apple.product-type.application"');
  if (targets.length !== 1) throw new Error('[MarcoJVM] Expected one iOS application target.');
  const [id, target] = targets[0];
  const outputPaths = ['"$(CODESIGNING_FOLDER_PATH)/lib"', '"$(CODESIGNING_FOLDER_PATH)/JavaHost"'];
  const currentPhase = target.buildPhases.find((phase) => phase.comment === jvmResourcePhase);
  if (currentPhase) {
    project.hash.project.objects.PBXShellScriptBuildPhase[currentPhase.value].outputPaths = outputPaths;
    return;
  }
  project.addBuildPhase([], 'PBXShellScriptBuildPhase', jvmResourcePhase, id, {
    shellPath: '/bin/sh',
    shellScript: '/bin/bash "$SCRIPT_INPUT_FILE_0" "$SCRIPT_INPUT_FILE_1" "$CODESIGNING_FOLDER_PATH"',
    inputPaths: [
      '"$(SRCROOT)/../scripts/jvm-probe/install-java-home.sh"',
      '"$(SRCROOT)/../modules/marco-jvm/ios/vendor/MarcoJVMHome.bundle"',
    ],
    outputPaths,
  });
}

module.exports = ({ config }) => {
  if (process.env.MARCO_JVM_SMOKE !== '1') return config;

  config.ios = { ...config.ios, deploymentTarget: '17.0' };
  return withXcodeProject(config, (projectConfig) => {
    configureJVMProject(projectConfig.modResults);
    return projectConfig;
  });
};
