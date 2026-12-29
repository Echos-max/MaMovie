const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  withDangerousMod,
  withXcodeProject,
} = require('@expo/config-plugins');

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

  const frameworkPath = path.join(
    vendorDirectory,
    FRAMEWORK_NAME
  );

  if (
    fs.existsSync(frameworkPath) &&
    fs.existsSync(path.join(frameworkPath, 'Info.plist'))
  ) {
    return frameworkPath;
  }

  if (fs.existsSync(frameworkPath)) {
    throw new Error(
      `[MarcoCPython] Existing framework directory is incomplete: ${frameworkPath}`
    );
  }

  if (!fs.existsSync(archivePath)) {
    throw new Error(
      `[MarcoCPython] Official Python XCFramework archive not found: ${archivePath}`
    );
  }

  fs.mkdirSync(vendorDirectory, {
    recursive: true,
  });

  const temporaryDirectory = fs.mkdtempSync(
    path.join(vendorDirectory, '.cpython-extract-')
  );

  try {
    execFileSync(
      'tar',
      ['-xzf', archivePath, '-C', temporaryDirectory],
      {
        stdio: 'inherit',
      }
    );

    const extractedFramework = findFramework(
      temporaryDirectory
    );

    if (!extractedFramework) {
      throw new Error(
        '[MarcoCPython] Python.xcframework was not found in the extracted archive'
      );
    }

    const extractedInfoPlist = path.join(
      extractedFramework,
      'Info.plist'
    );

    if (!fs.existsSync(extractedInfoPlist)) {
      throw new Error(
        '[MarcoCPython] Extracted Python.xcframework is missing Info.plist'
      );
    }

    fs.cpSync(
      extractedFramework,
      frameworkPath,
      {
        recursive: true,
        errorOnExist: true,
      }
    );

    return frameworkPath;
  } finally {
    fs.rmSync(temporaryDirectory, {
      recursive: true,
      force: true,
    });
  }
}

function addPythonBuildPhase(project, projectRoot) {
  const nativeTargets = project.pbxNativeTargetSection();

  const applicationTargets = Object.entries(nativeTargets).filter(
    ([key, value]) =>
      !key.endsWith('_comment') &&
      value &&
      typeof value.productType === 'string' &&
      value.productType.replace(/^"|"$/g, '') ===
        'com.apple.product-type.application'
  );

  if (applicationTargets.length !== 1) {
    throw new Error(
      `[MarcoCPython] Expected exactly one iOS application target, found ${applicationTargets.length}`
    );
  }

  const applicationTargetUuid = applicationTargets[0][0];
  const applicationTarget = applicationTargets[0][1];
  const target = applicationTarget;

  if (!Array.isArray(target.buildPhases)) {
    throw new Error(
      '[MarcoCPython] Main application target has no build phases'
    );
  }

  const shellPhases =
    project.hash.project.objects.PBXShellScriptBuildPhase || {};

  const existingPhase = target.buildPhases.find((phase) => {
    const phaseData = shellPhases[phase.value];

    return (
      phaseData &&
      phaseData.name &&
      phaseData.name.replace(/^"|"$/g, '') === PHASE_NAME
    );
  });

  if (existingPhase) {
    return;
  }
  const frameworkPath =
    '$(SRCROOT)/../modules/marco-cpython/ios/vendor/Python.xcframework';

  const packagesPath =
    '$(SRCROOT)/../modules/marco-cpython/ios/app_packages';

  const shellScript = [
    'set -e',
    '',
    `PYTHON_XCFRAMEWORK="${frameworkPath}"`,
    `PYTHON_APP_PACKAGES="${packagesPath}"`,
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
    'mkdir -p "$PYTHON_APP_PACKAGES"',
    '. "$PYTHON_XCFRAMEWORK/build/utils.sh"',
    'install_python "$PYTHON_XCFRAMEWORK" "$CODESIGNING_FOLDER_PATH" "$PYTHON_APP_PACKAGES"',
    '',
  ].join('\n');

  project.addBuildPhase(
    [],
    'PBXShellScriptBuildPhase',
    PHASE_NAME,
    applicationTargetUuid,
    {
      shellPath: '/bin/sh',
      shellScript,
      inputPaths: [
        frameworkPath,
      ],
      outputPaths: [
        '$(CODESIGNING_FOLDER_PATH)/python/lib',
      ],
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
      modConfig.modResults,
      modConfig.modRequest.projectRoot
    );

    return modConfig;
  });

  return config;
}

module.exports = withMarcoCPython;
