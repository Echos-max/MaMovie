Pod::Spec.new do |s|
  s.name = 'MarcoJVM'
  s.version = '1.0.0'
  s.summary = 'OpenJDK Zero startup verification for Marco Movie'
  s.homepage = 'https://openjdk.org/'
  s.license = { :type => 'GPL-2.0 with Classpath Exception' }
  s.author = 'Marco'
  s.source = { :git => '' }
  s.platform = :ios, '17.0'
  s.swift_version = '5.9'
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.libraries = 'c++', 'z', 'iconv'
  s.frameworks = 'Foundation', 'Security', 'CoreGraphics'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) MARCO_JVM_APP=1',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(PODS_TARGET_SRCROOT)/vendor/include"'
  }
  s.user_target_xcconfig = {
    'OTHER_LDFLAGS' => '$(inherited) -force_load "$(PODS_ROOT)/../../modules/marco-jvm/ios/vendor/libMarcoJVM.a" -Wl,-export_dynamic'
  }
end
