Pod::Spec.new do |s|
  s.name             = 'MarcoCPython'
  s.version          = '1.0.0'
  s.summary          = 'Embedded CPython 3.15 runtime for Marco Movie'
  s.description      = 'Native iOS CPython runtime backed by the official Python iOS XCFramework'
  s.author           = 'Marco'
  s.homepage         = 'https://www.python.org/'
  s.license          = { :type => 'PSF-2.0' }

  s.platform         = :ios, '16.4'
  s.swift_version    = '5.9'
  s.source           = { :git => '' }

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.{h,c,swift}'
  s.public_header_files = 'MarcoCPythonBridge.h'

  s.vendored_frameworks = 'vendor/Python.xcframework'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'CLANG_ENABLE_MODULES' => 'YES',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(PODS_TARGET_SRCROOT)/vendor/Python.xcframework/ios-arm64_x86_64-simulator/Python.framework/Headers" "$(PODS_TARGET_SRCROOT)/vendor/Python.xcframework/ios-arm64/Python.framework/Headers"'
  }
end
