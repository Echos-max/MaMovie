Pod::Spec.new do |s|
  s.name             = 'MarcoQuickJS'
  s.version          = '1.0.0'
  s.summary          = 'Isolated QuickJS-ng JavaScript runtime for Marco Movie'
  s.description      = 'Native iOS QuickJS-ng runtime with controlled execution boundaries'
  s.author           = 'Marco'
  s.homepage         = 'https://docs.expo.dev/modules/'
  s.license          = { :type => 'MIT' }

  s.platform         = :ios, '16.4'
  s.swift_version    = '5.9'
  s.source           = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,c,swift}'
  s.public_header_files = 'QuickJSRuntime.h'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'CLANG_C_LANGUAGE_STANDARD' => 'c11',
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) _GNU_SOURCE',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(PODS_TARGET_SRCROOT)/quickjs-ng"'
  }

  s.libraries = 'm'
end