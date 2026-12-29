const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  withDangerousMod,
  withXcodeProject,
} = require('expo/config-plugins');

const MODULE_RELATIVE_PATH = path.join(
  'modules',
  'marco-cpython',
  'ios'
);

const FRAMEWORK_NAME = 'Python.xcframework';
const PHASE_NAME = 'Process Python libraries';

function findFramework(directory, depth = 0) {
  if (depth > 6 || !fs.existsSync(directory)) {
    return null;
  }

  const entries = fs.readdirSync(directory, {
    withFileTypes: true,
  });

  for (const entry of entries) {
    if (
      entry.isDirectory() &&
      entry.name === FRAMEWORK_NAME
    ) {
      return path.join(directory, entry.name);
    }
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const result = findFramework(
      path.join(directory, entry.name),
      depth + 1
    );

    if (result) {
      return result;
    }
  }

  return null;
}

function extractPythonFramework(projectRoot) {
  const moduleDirectory = path.join(
    projectRoot,
    MODULE_RELATIVE_PATH
  );

  const vendorDirectory = path.join(
    moduleDirectory,
    'vendor'
  );

  const archivePath = path.join(
    vendorDirectory,
    'python-3.15.2-iOS-XCframework.tar.gz'
  );

  const expectedFrameworkPath = path.join(
    vendorDirectory,
    FRAMEWORK_NAME
  );

  fs.mkdirSync(vendorDirectory, {
    recursive: true,
  });

  if (!fs.existsSync(expectedFrameworkPath)) {
    if (!fs.existsSync(archivePath)) {
      throw new Error(
        `[MarcoCPython] Python XCFramework archive not found: ${archivePath}`
      );
    }

    execFileSync(
      'tar',
      [
        '-xzf',
        archivePath,
        '-C',
        vendorDirectory,
      ],
      {
        stdio: 'inherit',
      }
    );

    const extractedFrameworkPath = findFramework(
      vendorDirectory
    );

    if (!extractedFrameworkPath) {
      throw new Error(
        '[MarcoCPython] Python.xcframework was not found after extraction'
      );
    }

    if (extractedFrameworkPath !== expectedFrameworkPath) {
      fs.renameSync(
        extractedFrameworkPath,
        expectedFrameworkPath
      );
    }
  }

  const utilsPath = path.join(
    expectedFrameworkPath,
    'build',
    'utils.sh'
  );

  if (!fs.existsSync(utilsPath)) {
    throw new Error(
      `[MarcoCPython] Official Python build/utils.sh not found: ${utilsPath}`
    );
  }
}

function addPythonBuildPhase(project) {
  const nativeTargets = project.pbxNativeTargetSection();

  const applicationTargets = Object.entries(nativeTargets).filter(
    ([uuid, target]) =>
      !uuid.startsWith('_') &&
      target &&
      target.productType ===
        '"com.apple.product-type.application"'
  );

  if (applicationTargets.length !== 1) {
    throw new Error(
      `[MarcoCPython] Expected exactly one application target, found ${applicationTargets.length}`
    );
  }

  const [applicationTargetUuid, target] = applicationTargets[0];

  // CPython packages its simulator extensions separately for each architecture.
  // Expo's remote iOS simulators run on Apple silicon.
  if (process.env.EAS_BUILD_PROFILE === 'development-simulator') {
    const objects = project.hash.project.objects;
    const configurations = objects.XCConfigurationList[target.buildConfigurationList];
    for (const { value } of configurations.buildConfigurations) {
      objects.XCBuildConfiguration[value].buildSettings['"ARCHS[sdk=iphonesimulator*]"'] = 'arm64';
    }
  }

  if (!Array.isArray(target.buildPhases)) {
    throw new Error(
      '[MarcoCPython] Application target build phases are unavailable'
    );
  }

  const frameworkPath =
    '"$(SRCROOT)/../modules/marco-cpython/ios/vendor/Python.xcframework"';
  const appPackagesSourcePath =
    '"$(SRCROOT)/../modules/marco-cpython/ios/app_packages"';
  const outputPath =
    '"$(CODESIGNING_FOLDER_PATH)/python/lib"';
  const appPackagesOutputPath =
    '"$(CODESIGNING_FOLDER_PATH)/python/app_packages"';
  const frameworkRelativePath =
    '../modules/marco-cpython/ios/vendor/Python.xcframework';

  const shellScript = [
    'set -e',
    '',
    `PYTHON_XCFRAMEWORK_RELATIVE="${frameworkRelativePath}"`,
    'PYTHON_XCFRAMEWORK="$PROJECT_DIR/$PYTHON_XCFRAMEWORK_RELATIVE"',
    '',
    'if [ ! -d "$PYTHON_XCFRAMEWORK" ]; then',
    '  echo "[MarcoCPython] Python.xcframework not found: $PYTHON_XCFRAMEWORK"',
    '  exit 1',
    'fi',
    '',
    'if [ ! -f "$PYTHON_XCFRAMEWORK/build/utils.sh" ]; then',
    '  echo "[MarcoCPython] Official Python build/utils.sh not found"',
    '  exit 1',
    'fi',
    '',
    '. "$PYTHON_XCFRAMEWORK/build/utils.sh"',
    'install_python "$PYTHON_XCFRAMEWORK_RELATIVE"',
    '',
    'APP_PACKAGES_SOURCE="$PROJECT_DIR/../modules/marco-cpython/ios/app_packages"',
    'APP_PACKAGES_DEST="$CODESIGNING_FOLDER_PATH/python/app_packages"',
    'rm -rf "$APP_PACKAGES_DEST"',
    'mkdir -p "$(dirname "$APP_PACKAGES_DEST")"',
    'if [ -d "$APP_PACKAGES_SOURCE" ]; then',
    '  /usr/bin/ditto "$APP_PACKAGES_SOURCE" "$APP_PACKAGES_DEST"',
    'else',
    '  mkdir -p "$APP_PACKAGES_DEST"',
    'fi',
    '',
  ].join('\n');

  const existingPhase = target.buildPhases.find(
    (phase) => phase.comment === PHASE_NAME
  );

  if (existingPhase) {
    const phaseUuid = existingPhase.value;
    const phaseObject =
      project.hash.project.objects.PBXShellScriptBuildPhase?.[phaseUuid];

    if (!phaseObject) {
      throw new Error(
        '[MarcoCPython] Existing Python build phase object is unavailable'
      );
    }

    phaseObject.shellScript = shellScript;
    phaseObject.inputPaths = [frameworkPath, appPackagesSourcePath];
    phaseObject.outputPaths = [outputPath, appPackagesOutputPath];
    return;
  }

  project.addBuildPhase(
    [],
    'PBXShellScriptBuildPhase',
    PHASE_NAME,
    applicationTargetUuid,
    {
      shellPath: '/bin/sh',
      shellScript,
      inputPaths: [frameworkPath, appPackagesSourcePath],
      outputPaths: [outputPath, appPackagesOutputPath],
    }
  );

  const addedPhase = target.buildPhases.find(
    (phase) => phase.comment === PHASE_NAME
  );

  if (!addedPhase) {
    throw new Error(
      '[MarcoCPython] Failed to add the Python processing build phase'
    );
  }

  const addedIndex = target.buildPhases.indexOf(addedPhase);
  target.buildPhases.splice(addedIndex, 1);

  const resourcesIndex = target.buildPhases.findIndex(
    (phase) => phase.comment === 'Resources'
  );

  const embedIndex = target.buildPhases.findIndex(
    (phase) => phase.comment === 'Embed Frameworks'
  );

  let insertionIndex;

  if (resourcesIndex >= 0) {
    insertionIndex = resourcesIndex + 1;
  } else if (embedIndex >= 0) {
    insertionIndex = embedIndex;
  } else {
    insertionIndex = target.buildPhases.length;
  }

  target.buildPhases.splice(
    insertionIndex,
    0,
    addedPhase
  );
}

function withMarcoCPython(config) {
  config = withDangerousMod(config, [
    'ios',
    async (modConfig) => {
      extractPythonFramework(
        modConfig.modRequest.projectRoot
      );

      const appPackagesDirectory = path.join(
        modConfig.modRequest.projectRoot,
        MODULE_RELATIVE_PATH,
        'app_packages'
      );

      fs.mkdirSync(appPackagesDirectory, {
        recursive: true,
      });

      return modConfig;
    },
  ]);

  config = withXcodeProject(config, (modConfig) => {
    addPythonBuildPhase(
      modConfig.modResults
    );

    return modConfig;
  });

  return config;
}

module.exports = withMarcoCPython;
